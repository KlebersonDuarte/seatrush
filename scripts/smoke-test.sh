#!/bin/sh
set -eu

api=http://localhost:4100
event=$api/api/v1/events/0e000000-0000-4000-8000-000000000001
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

expect() {
  if [ "$2" != "$3" ]; then
    echo "FAILED: $1 (expected $2, got $3)"
    exit 1
  fi
  echo "ok: $1"
}

status() {
  curl -s -o "$work/body" -w '%{http_code}' "$@" || true
}

wait_until_ready() {
  for _ in $(seq 1 60); do
    [ "$(status "$api/health/ready")" = 200 ] && return
    sleep 1
  done
  echo "FAILED: the API is not ready"
  exit 1
}

reserve() {
  status -b "$work/$1" -H 'Content-Type: application/json' \
    -d "{\"seats\":[{\"seatId\":\"$seat\",\"priceType\":\"half\"}]}" "$event/reservation"
}

wait_until_ready
status "$event/seats" > /dev/null
seat=$(grep -o '"id":"[^"]*","area":"[^"]*","row":"[^"]*","number":[0-9]*,"status":"available"' "$work/body" \
  | head -n 1 | cut -d'"' -f4)
expect "first buyer session" 204 "$(status -c "$work/first" -X POST "$api/api/v1/buyer-session")"
expect "second buyer session" 204 "$(status -c "$work/second" -X POST "$api/api/v1/buyer-session")"
expect "seat reserved" 201 "$(reserve first)"
expect "same request repeated" 200 "$(reserve first)"
expect "seat refused to another buyer" 409 "$(reserve second)"

docker compose stop postgres > /dev/null 2>&1
expect "sale paused without the database" 503 "$(status "$event")"
expect "process alive without the database" 200 "$(status "$api/health/live")"
docker compose start postgres > /dev/null 2>&1
wait_until_ready
expect "reservation kept after the outage" 200 "$(status -b "$work/first" "$event/reservation")"

expect "reservation released" 204 "$(status -b "$work/first" -X DELETE "$event/reservation")"
expect "seat free for the other buyer" 201 "$(reserve second)"
expect "cleanup" 204 "$(status -b "$work/second" -X DELETE "$event/reservation")"
