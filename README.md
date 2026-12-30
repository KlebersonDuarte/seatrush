# SeatRush

Numbered seat ticket sales that survive the opening rush. The main promise: **a seat is never sold twice, whatever fails.**

> In development. Part 1 of 7 is ready: events, seat map and reservations. Payment, the site, the virtual queue and automatic scaling come next. Shows, people and prices are fictitious.

## Run

Docker is the only requirement.

```sh
docker compose up --build --detach
```

The API answers at `http://localhost:4100`, with three demonstration events. Running the command again renews their dates.

| Request | Purpose |
|---|---|
| `GET /api/v1/events` | Upcoming events |
| `GET /api/v1/events/{id}` | Prices, tickets left and half-price tickets left |
| `GET /api/v1/events/{id}/seats` | Seat map |
| `POST /api/v1/buyer-session` | Protected cookie that identifies the buyer |
| `POST /api/v1/events/{id}/reservation` | Reserve from 1 to 6 seats for 5 minutes |
| `GET` and `DELETE /api/v1/events/{id}/reservation` | Read or release the reservation |

Body of a reservation:

```json
{ "seats": [{ "seatId": "00000000-0000-0000-0000-000000000000", "priceType": "half" }] }
```

Errors follow RFC 9457 and carry a stable `code`, such as `seats_taken` or `half_price_sold_out`.

## How a seat is protected

- **PostgreSQL decides.** `seat_allocations` has one row per event and seat. Two people cannot insert the same key, even through different copies of the API.
- **All or nothing.** A group of seats is taken in a single transaction, always in the same order, so groups that overlap wait for each other instead of blocking forever.
- **Expiration does not depend on a timer.** An expired seat can be taken over at once. A background task only puts the counters in order.
- **Half price.** 40% of the tickets stay reserved for half price until 48 hours before the event, as Brazilian law requires. The count changes in the same transaction as the seats.
- **Repeating is safe.** A double click or a lost answer returns the same reservation.

The API connects with a database user that cannot change prices, past orders or the structure. The buyer code is stored only as a hash.

## Test

Requires the .NET 10 SDK and Docker. The tests use a real PostgreSQL.

```sh
cd backend
dotnet test --solution SeatRush.slnx
```

They include 100 people disputing one seat, overlapping groups, repeated clicks, and cleaning, release and takeover at the same time. With the containers running, `sh scripts/smoke-test.sh` also stops the database in the middle of a sale.

## Known limits

- Until the virtual queue arrives, one person can create many sessions and hold many seats.
- The passwords in `compose.yaml` are only for local use, and the ports only answer on this computer.

## License

[Apache 2.0](LICENSE)
