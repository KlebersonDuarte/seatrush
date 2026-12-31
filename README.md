# SeatRush

Numbered seat ticket sales that survive the opening rush. The main promise: **a seat is never sold twice, whatever fails.**

> In development. Parts 1 and 2 of 7 are ready: seats, reservations, simulated payment, tickets and cancellation. The site, the virtual queue, the organizer panel and automatic scaling come next. Shows, people and prices are fictitious.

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
| `POST /api/v1/events/{id}/reservation/payment` | Start the simulated payment. Requires a UUID in `Idempotency-Key` |
| `GET /api/v1/orders` | Purchases of this buyer |
| `GET /api/v1/orders/{id}` | Order, payment and tickets. Opened by the cookie or by the `Order-Code` header |
| `POST /api/v1/orders/{id}/cancellation` | Cancel within 7 days, before the event, with a full refund |

Body of a reservation:

```json
{ "seats": [{ "seatId": "00000000-0000-0000-0000-000000000000", "priceType": "half" }] }
```

The price type is `full`, `half` or `senior`. Body of a payment:

```json
{ "buyerName": "Ana Teste", "scenario": "approve" }
```

No money moves and there is no card field. The scenario chooses how the simulator behaves: `approve`, `decline`, `repeat` (answers twice), `late` (answers after the seats were released) or `silent` (never answers).

Errors follow RFC 9457 and carry a stable `code`, such as `seats_taken` or `half_price_sold_out`.

## How a seat is protected

- **PostgreSQL decides.** `seat_allocations` has one row per event and seat. Two people cannot insert the same key, even through different copies of the API.
- **All or nothing.** A group of seats is taken in a single transaction, always in the same order, so groups that overlap wait for each other instead of blocking forever.
- **Expiration does not depend on a timer.** An expired seat can be taken over at once. A background task only puts the counters in order.
- **Half price.** 40% of the tickets stay reserved for half price until 48 hours before the event, as Brazilian law requires. The count changes in the same transaction as the seats.
- **Repeating is safe.** A double click or a lost answer returns the same reservation.

## How a payment survives failures

```mermaid
flowchart LR
    Buyer --> API
    API -->|order and request in one transaction| DB[(PostgreSQL)]
    DB -->|pending requests| Worker
    Worker -->|payments.requests| MQ[[RabbitMQ]]
    MQ --> Simulator[Payment simulator]
    Simulator -->|payments.answers| MQ
    MQ --> Worker
    Worker -->|answer applied once| DB
```

- **The API does not need RabbitMQ.** The payment request is saved together with the order, and the worker sends it later. If the order expires first, the request is withdrawn and nothing is charged.
- **Messages may repeat, results may not.** Each answer moves the payment from one state to the next only once.
- **Late approval becomes a refund.** Seats already returned to sale are never taken back. The same happens when the provider approves a payment it had declined.
- **Broken messages step aside.** After five failed attempts they go to a separate queue and the others continue. Lost connections and database problems never count as a failure of the message.
- **Half price by law.** `half` uses the reserved 40%. `senior` has its own legal right, without a limit, and does not use that reserve.

The worker erases the name, the order code and the tickets 30 days after the event. It works in small batches, so a large event or a locked order does not stop it. The API connects with a database user that cannot change prices, past orders or the structure. The buyer code is stored only as a hash.

## Test

Requires the .NET 10 SDK and Docker. The tests use a real PostgreSQL and a real RabbitMQ.

```sh
cd backend
dotnet test --solution SeatRush.slnx
```

They include 100 people disputing one seat, overlapping groups, repeated clicks, and approval and expiration at the same time, and a crowd paying while programs restart. With the containers running, `sh scripts/smoke-test.sh` also stops the database and RabbitMQ in the middle of a sale.

## Known limits

- Until the virtual queue arrives, one person can create many sessions and hold many seats.
- The sale ends when the event starts. A reservation made before that cannot start a payment afterwards.
- A payment that never gets an answer stays as `requested` after its order expires. A real provider would need a daily check of these cases.
- The passwords in `compose.yaml` are only for local use, and the ports only answer on this computer.

## License

[Apache 2.0](LICENSE)
