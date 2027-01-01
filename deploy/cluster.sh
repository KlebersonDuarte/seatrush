#!/usr/bin/env bash
set -euo pipefail

readonly cluster=seatrush
readonly node="$cluster-control-plane"
readonly kubeconfig=/state/kubeconfig
readonly minimum_memory_mb=3072
readonly minimum_disk_mb=8192
readonly images=(api worker payments web)

say() { printf '==> %s\n' "$*"; }

fail() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'USAGE'
Usage: docker compose --file deploy/compose.yaml run --rm cluster <command>

  up                  create or update the cluster and everything in it
  stop                turn it off and keep the data
  down                remove it with its data
  status              copies, memory and processor in use
  rush [people]       simulate the opening of a sale (3000 people)
  update [people]     the same, replacing every copy in the middle of the sale
  failures [people]   the same, killing each service in the middle of the sale
  kubectl <args>      run kubectl in this cluster only
USAGE
}

k() { kubectl --kubeconfig "$kubeconfig" --context "kind-$cluster" "$@"; }

node_status() { docker inspect -f '{{.State.Status}}' "$node" 2>/dev/null || true; }

require_running() { [ "$(node_status)" = running ] || fail "the cluster is off. Run: up"; }

require_room() {
  local others memory disk
  others=$(docker ps --filter label=io.x-k8s.kind.cluster --format '{{.Label "io.x-k8s.kind.cluster"}}' | grep -vx "$cluster" | sort -u | tr '\n' ' ' || true)
  [ -z "$others" ] || fail "another cluster is on: ${others% }. This computer runs one at a time. Nothing was changed."
  memory=$(awk '/MemAvailable/ { print int($2 / 1024) }' /proc/meminfo)
  [ "$memory" -ge "$minimum_memory_mb" ] || fail "Docker has $memory MB of free memory and the cluster needs $minimum_memory_mb. Nothing was changed."
  disk=$(df -Pm /state | awk 'NR == 2 { print $4 }')
  [ "$disk" -ge "$minimum_disk_mb" ] || fail "Docker has $disk MB of free disk and the cluster needs $minimum_disk_mb. Nothing was changed."
}

read_kubeconfig() {
  (umask 077 && kind get kubeconfig --internal --name "$cluster" >"$kubeconfig")
  for _ in $(seq 60); do
    k get --raw /readyz >/dev/null 2>&1 && return
    sleep 2
  done
  fail "Kubernetes did not answer in 2 minutes."
}

turn_on() {
  case "$(node_status)" in
    running) ;;
    "")
      require_room
      say "Creating the cluster"
      kind create cluster --config deploy/kind.yaml --kubeconfig "$kubeconfig" --wait 120s --quiet || {
        kind delete cluster --name "$cluster" --quiet || true
        fail "the cluster was not created. The reason is above."
      }
      ;;
    *)
      require_room
      say "Turning on the cluster"
      docker start "$node" >/dev/null
      ;;
  esac
  docker update --restart=no "$node" >/dev/null
  read_kubeconfig
}

# The databases save and close before the cluster goes off. Without this, they would be killed.
turn_off() {
  docker exec "$node" systemctl stop kubelet
  docker exec "$node" sh -c \
    'crictl ps -q --label io.kubernetes.pod.namespace=seatrush | xargs -r -n 1 -P 20 crictl stop --timeout 60' >/dev/null
  docker stop --time 20 "$node" >/dev/null
  say "The cluster is off. The data was kept."
}

image_id() { docker image inspect -f '{{.Id}}' "seatrush-$1:local" | cut -d: -f2 | cut -c1-12; }

build() {
  docker build --quiet --provenance=false --tag "seatrush-$1:local" "${@:2}" >/dev/null || fail "the image of $1 was not built."
}

load_images() {
  local name tagged missing=()
  say "Building the images"
  build web web &
  for name in api worker payments; do build "$name" --target "$name" .; done
  wait $! || exit 1
  for name in "${images[@]}"; do
    tagged="seatrush-$name:$(image_id "$name")"
    docker exec "$node" crictl inspecti -q "docker.io/library/$tagged" >/dev/null 2>&1 && continue
    docker tag "seatrush-$name:local" "$tagged"
    missing+=("$tagged")
  done
  [ ${#missing[@]} -gt 0 ] || return 0
  say "Sending ${#missing[@]} images to the cluster"
  kind load docker-image --name "$cluster" "${missing[@]}" >/dev/null 2>&1 || fail "the images did not enter the cluster."
  docker image rm "${missing[@]}" >/dev/null
}

# Each version of an image has its own tag, so a new version replaces the copies and the same one changes nothing.
with_versions() {
  local name expressions=()
  for name in "${images[@]}"; do
    expressions+=(-e "s#seatrush-$name:local#seatrush-$name:$(image_id "$name")#")
  done
  sed "${expressions[@]}"
}

apply() { k apply --server-side --force-conflicts -f - >/dev/null; }

render() { kubectl kustomize --load-restrictor LoadRestrictionsNone "deploy/kubernetes/$1"; }

wait_for() {
  k -n "$1" rollout status "$2" --timeout=300s >/dev/null || fail "$2 did not start. To see why: kubectl -n $1 describe $2"
}

random_password() { head -c 32 /dev/urandom | base64 | tr -d '/+=\n'; }

keep_passwords() {
  k -n seatrush get secret passwords >/dev/null 2>&1 && return
  local name
  {
    for name in postgres owner app rabbitmq redis pass; do printf '%s=%s\n' "$name" "$(random_password)"; done
    printf 'organizer=%s\n' "$ORGANIZER_PASSWORD"
  } | k -n seatrush create secret generic passwords --from-env-file=/dev/stdin >/dev/null
}

migrate() {
  say "Preparing the database"
  k -n seatrush delete job migrate --ignore-not-found >/dev/null
  with_versions <deploy/kubernetes/migrate.yaml | apply
  k -n seatrush wait --for=condition=complete job/migrate --timeout=180s >/dev/null ||
    fail "the database was not prepared. To see why: kubectl -n seatrush logs job/migrate"
}

up() {
  turn_on
  load_images
  say "Starting the entrance, the metrics and the databases"
  apply <deploy/kubernetes/namespace.yaml
  apply <deploy/kubernetes/traefik.yaml
  # kind signs the certificate of its own node, which the metrics server does not know.
  sed 's/--metric-resolution=15s/--metric-resolution=10s\n        - --kubelet-request-timeout=5s\n        - --kubelet-insecure-tls/' /manifests/metrics-server.yaml | apply
  keep_passwords
  render data | apply
  local name
  for name in postgres rabbitmq redis; do wait_for seatrush "statefulset/$name"; done
  migrate
  say "Starting SeatRush"
  render app | with_versions | apply
  for name in api web worker payments; do wait_for seatrush "deployment/$name"; done
  wait_for traefik deployment/traefik
  wait_for kube-system deployment/metrics-server
  say "Ready: http://localhost:4120"
}

status() {
  require_running
  k -n seatrush get horizontalpodautoscaler,pods
  k top pods -n seatrush 2>/dev/null || say "The metrics arrive some seconds after the start."
  k top node 2>/dev/null || true
}

simulate() {
  require_running
  KUBECONFIG="$kubeconfig" exec node deploy/rush.mjs "$@"
}

command=${1:-}
[ $# -eq 0 ] || shift
case "$command" in
  up) up ;;
  stop)
    require_running
    turn_off
    ;;
  down)
    kind delete cluster --name "$cluster" --quiet
    rm -f "$kubeconfig"
    say "The cluster was removed."
    ;;
  status) status ;;
  rush | update | failures) simulate "$command" "$@" ;;
  kubectl)
    require_running
    k "$@"
    ;;
  *)
    usage
    [ -z "$command" ] || exit 1
    ;;
esac
