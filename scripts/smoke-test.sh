#!/bin/sh
set -eu

api=http://localhost:4100
site=http://localhost:4101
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
    [ "$(status "$api/health/ready")" = 200 ] && [ "$(status "$site/privacy")" = 200 ] && return
    sleep 1
  done
  echo "FAILED: the system is not ready"
  exit 1
}

reserve() {
  status -b "$work/$1" -H 'Content-Type: application/json' \
    -d "{\"seats\":[{\"seatId\":\"$seat\",\"priceType\":\"half\"}]}" "$event/reservation"
}

pay() {
  status -b "$work/$1" -H 'Content-Type: application/json' -H "Idempotency-Key: $2" \
    -d "{\"buyerName\":\"Ana Teste\",\"scenario\":\"$3\"}" "$event/reservation/payment"
}

remember_order() {
  order=$api/api/v1/orders/$(cut -d'"' -f4 "$work/body")
}

payment_state() {
  status -b "$work/$1" "$order" > /dev/null
  grep -o '"paymentStatus":"[^"]*"' "$work/body" | cut -d'"' -f4
}

wait_for_payment() {
  for _ in $(seq 1 60); do
    [ "$(payment_state "$1")" = "$2" ] && break
    sleep 1
  done
  expect "payment $2" "$2" "$(payment_state "$1")"
}

go_in() {
  expect "$1 buyer in line" 200 "$(status -b "$work/$1" -X POST "$event/line")"
  expect "$1 buyer inside" 200 "$(status -b "$work/$1" -c "$work/$1" -X POST "$event/line/entry")"
}

sign_in() {
  status -c "$work/organizer" -H 'Content-Type: application/json' \
    -d "{\"username\":\"demo\",\"password\":\"$1\"}" "$api/api/v1/organizer/session"
}

open_panel_from() {
  curl -s -o /dev/null -w '%{http_code}' --http1.1 --max-time 3 -b "$work/organizer" -H "Origin: $2" \
    -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H 'Sec-WebSocket-Key: c2VhdHJ1c2gtc21va2UtMQ==' "$1/live/sales" || true
}

pause_entry() {
  status -b "$work/organizer" -X PUT -H 'Content-Type: application/json' -d "{\"paused\":$1}" \
    "$api/api/v1/organizer/events/0e000000-0000-4000-8000-000000000001/entry"
}

wait_until_ready
expect "organizer refused with a wrong password" 401 "$(sign_in 'not the password')"
expect "organizer signed in" 204 "$(sign_in "${ORGANIZER_PASSWORD:-open-the-stage-door}")"
expect "organizer events closed to strangers" 401 "$(status "$api/api/v1/organizer/events")"
expect "live panel open to its own site" 101 "$(open_panel_from "$site" "$site")"
expect "live panel closed to another page" 401 "$(open_panel_from "$site" http://localhost:4199)"
status "$event/seats" > /dev/null
seat=$(grep -o '"id":"[^"]*","area":"[^"]*","row":"[^"]*","number":[0-9]*,"status":"available"' "$work/body" \
  | head -n 1 | cut -d'"' -f4)
expect "site shows the events" 200 "$(status "$site/")"
grep -q 'Midnight Signal' "$work/body" || { echo "FAILED: the home page has no events"; exit 1; }
expect "site forwards to the API" 200 "$(status "$site/api/v1/events")"
expect "first buyer session" 204 "$(status -c "$work/first" -X POST "$api/api/v1/buyer-session")"
expect "second buyer session" 204 "$(status -c "$work/second" -X POST "$api/api/v1/buyer-session")"
expect "seat refused without going through the line" 403 "$(reserve first)"
go_in first
go_in second
expect "seat reserved" 201 "$(reserve first)"
expect "same request repeated" 200 "$(reserve first)"
expect "seat refused to another buyer" 409 "$(reserve second)"

docker compose stop postgres > /dev/null 2>&1
expect "sale paused without the database" 503 "$(status "$event")"
expect "process alive without the database" 200 "$(status "$api/health/live")"
docker compose start postgres > /dev/null 2>&1
wait_until_ready
expect "organizer still signed in after the outage" 200 "$(status -b "$work/organizer" "$api/api/v1/organizer/events")"
expect "reservation kept after the outage" 200 "$(status -b "$work/first" "$event/reservation")"

expect "reservation released" 204 "$(status -b "$work/first" -X DELETE "$event/reservation")"

docker compose stop redis > /dev/null 2>&1
expect "entry paused without Redis" 204 "$(pause_entry true)"
expect "entry resumed without Redis" 204 "$(pause_entry false)"
expect "nobody new enters without Redis" 503 "$(status -b "$work/first" -X POST "$event/line")"
expect "whoever is inside continues without Redis" 201 "$(reserve second)"
docker compose start redis > /dev/null 2>&1
for _ in $(seq 1 30); do
  [ "$(status -b "$work/first" "$event/line")" = 200 ] && break
  sleep 1
done
expect "place kept after Redis returns" inside "$(grep -o '"phase":"[^"]*"' "$work/body" | cut -d'"' -f4)"

key=10000000-0000-4000-8000-000000000001
expect "payment started" 202 "$(pay second $key repeat)"
remember_order
expect "same payment repeated" 202 "$(pay second $key repeat)"
wait_for_payment second approved
expect "sold seat refused to another buyer" 409 "$(reserve first)"
expect "order cancelled" 202 "$(status -b "$work/second" -X POST "$order/cancellation")"
wait_for_payment second refunded

expect "place given away after the payment" 403 "$(reserve second)"
expect "seat reserved again" 201 "$(reserve first)"
docker compose stop rabbitmq > /dev/null 2>&1
expect "payment accepted without RabbitMQ" 202 "$(pay first $key approve)"
remember_order
expect "payment waiting" requested "$(payment_state first)"
docker compose stop postgres > /dev/null 2>&1
docker compose start rabbitmq postgres > /dev/null 2>&1
wait_until_ready
wait_for_payment first approved
expect "cleanup" 202 "$(status -b "$work/first" -X POST "$order/cancellation")"
wait_for_payment first refunded
