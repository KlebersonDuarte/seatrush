# SeatRush

Numbered seat ticket sales that survive the opening rush. The main promise: **a seat is never sold twice, whatever fails.**

Version 1.0.0 has the buyer site with a live map, a fair virtual line, simulated payment, tickets, cancellation, an organizer panel and automatic scaling in Kubernetes. Shows, people and prices are fictitious.

## Run

Docker is the only requirement.

```sh
docker compose up --build --detach
```

Open `http://localhost:4101`. There are four demonstration events, and running the command again renews their dates. The API answers at `http://localhost:4100`.

The site is made with Next.js, Tailwind CSS and Motion. The home page is the front of a theater, and every show has its own poster and colors. The map shows the room as the artist sees it, from the stage. You say how many people are going and choose exactly that number of seats.

### See the line move

`Doors at Nine` opens three minutes after the command above and lets in three people at a time. Open its page in the browser and send a synthetic crowd to the same door. This script needs Node.js 24:

```sh
node scripts/crowd.mjs 20
```

### Enter as the organizer

Open `http://localhost:4101/organizer` and sign in with the user `demo`. The local password is in `compose.yaml`, next to `Organizer__Password`. It is only used to create the account, so starting the system again never replaces a password that you changed. There you publish an event, open the sale, pause the entry and watch the room fill from the booth at the back of the house.

There is no public registration. This command creates another account, or replaces the password of an existing one and ends its sessions. The password needs at least 12 characters:

```sh
docker compose run --rm --env Organizer__Password=choose-your-own-here migrate organizer ana
```

## Run the rush in Kubernetes

The same system also runs in a local Kubernetes cluster, where 3,000 synthetic people dispute 1,000 seats. It needs Docker with 3 GB of free memory, and nothing else is installed. The first time takes a few minutes.

```sh
docker compose --file deploy/compose.yaml run --rm cluster up
docker compose --file deploy/compose.yaml run --rm cluster rush
```

The site answers at `http://localhost:4120`. Each simulation follows the path of the site: waits in line through a live channel, watches the map, chooses seats, pays and receives the tickets. At the end it compares the database with the tickets that the buyers received.

| Command | What it does |
|---|---|
| `up` | Creates the cluster, or updates it after a change in the code |
| `rush [people]` | Opens a sale and waits for the extra copies to come and go |
| `update [people]` | The same, replacing every copy in the middle of the sale |
| `failures [people]` | The same, killing each service in the middle of the sale |
| `status` | Copies, memory and processor in use |
| `stop` and `down` | Turn off and keep the data, or remove everything |

## API

| Request | Purpose |
|---|---|
| `GET /api/v1/events` | Upcoming events |
| `GET /api/v1/events/{id}` | Prices, tickets left and half-price tickets left |
| `GET /api/v1/events/{id}/seats` | Seat map |
| `POST /api/v1/buyer-session` | Protected cookie that identifies the buyer |
| `POST /api/v1/events/{id}/line` | Enter the line, or read the place already held |
| `GET` and `DELETE /api/v1/events/{id}/line` | Read or give up the place |
| `POST /api/v1/events/{id}/line/entry` | Go in when called. Returns the pass as a cookie |
| `POST /api/v1/events/{id}/reservation` | Reserve from 1 to 6 seats for 5 minutes |
| `GET` and `DELETE /api/v1/events/{id}/reservation` | Read or release the reservation |
| `POST /api/v1/events/{id}/reservation/payment` | Start the simulated payment. Requires a UUID in `Idempotency-Key` |
| `GET /api/v1/orders` | Purchases of this buyer |
| `GET /api/v1/orders/{id}` | Order, payment and tickets. Opened by the cookie or by the `Order-Code` header |
| `POST /api/v1/orders/{id}/cancellation` | Cancel within 7 days, before the event, with a full refund |
| `POST`, `GET` and `DELETE /api/v1/organizer/session` | Sign in, see who is signed in, sign out |
| `GET /api/v1/organizer/rooms` | Rooms to sell |
| `GET /api/v1/organizer/events` | Own events with their sales |
| `PUT`, `GET` and `DELETE /api/v1/organizer/events/{id}` | Publish, read, or remove before the opening |
| `PUT /api/v1/organizer/events/{id}/opening` | Change the opening, or open now |
| `PUT /api/v1/organizer/events/{id}/entry` | Pause or resume the entry |

Body of a reservation:

```json
{ "seats": [{ "seatId": "00000000-0000-0000-0000-000000000000", "priceType": "half" }] }
```

The price type is `full`, `half` or `senior`. Body of a payment:

```json
{ "buyerName": "Ana Teste", "scenario": "approve" }
```

No money moves and there is no card field. The scenario chooses how the simulator behaves: `approve`, `decline`, `repeat` (answers twice), `late` (answers after the seats were released) or `silent` (never answers).

Errors follow RFC 9457 and carry a stable `code`, such as `seats_taken`, `turn_required` or `half_price_sold_out`.

## How a seat is protected

- **PostgreSQL decides.** `seat_allocations` has one row per event and seat. Two people cannot insert the same key, even through different copies of the API.
- **All or nothing.** A group of seats is taken in a single transaction, always in the same order, so groups that overlap wait for each other instead of blocking forever.
- **Expiration does not depend on a timer.** An expired seat can be taken over at once. A background task only puts the counters in order.
- **Half price.** 40% of the tickets stay reserved for half price until 48 hours before the event, as Brazilian law requires. The count changes in the same transaction as the seats.
- **Repeating is safe.** A double click or a lost answer returns the same reservation.

## How the line works

```mermaid
stateDiagram-v2
    [*] --> Early: arrives up to 1 hour before
    [*] --> Waiting: arrives after the opening
    Early --> Waiting: draw at the opening
    Waiting --> Called: a place inside is free
    Called --> Inside: goes in within 60 seconds
    Called --> Waiting: did not go in, moves to the end
    Inside --> [*]: pays, leaves or 10 minutes pass
```

- **Arriving first gives no advantage.** Everyone who is there before the opening receives a random order. After it, the order of arrival counts.
- **The number inside never passes the limit of the event.** One Lua script in Redis moves the whole line in a single step, so several copies of the API cannot let extra people in.
- **The line does not decide who gets a seat.** It only limits how many people try at the same time. PostgreSQL still decides.
- **Whoever is inside keeps buying if Redis stops.** The pass is a signed cookie that the API can check alone. Nobody new goes in until Redis returns, and Redis writes the line to disk to restore the places.
- **An open page holds the place.** Two minutes without the page gives the place to the next person. Time with the whole system stopped does not count. The same browser has a single place, in any number of tabs.
- **Repeating commands does not help.** Each buyer can send 40 at once, such as entering the line or reserving, and 4 more per second. Reading pages has no limit.

## How the map stays live

- **One stream per page.** The page receives the whole room first and then only the changes, through SignalR over WebSocket.
- **The API compares the room every 250 ms.** One reader serves everyone watching the same event. It notices changes made by the worker, by other copies of the API and by reservations that expired, without a message for each case.
- **A broken connection hides nothing.** The page says that the map is paused, reads it again every few seconds and receives the whole room when the connection returns.
- **The map is only a view.** The reservation is still decided by PostgreSQL. If someone was faster, the page removes only the lost seats from the choice.
- **Large rooms stay light.** Above 1,500 seats, only the rows near the screen are drawn in detail.

The browser only talks to the site, which forwards `/api` and `/live` to the API. The private link of an order carries its code after `#`, a part that browsers never send to servers.

## How the organizer is protected

- **Each organizer reaches only their own events.** The event of someone else answers as if it did not exist, also in the live channel.
- **The session can end at any moment.** The browser keeps a random code in a protected cookie, and PostgreSQL keeps only its hash. Signing out or changing the password closes every open panel within a second.
- **Guessing is slow.** Five attempts at once per user name, then one every 12 seconds. An unknown name takes the same time and receives the same answer as a wrong password.
- **Other pages cannot use the session.** It is ignored when the browser says that the request, or the live channel, came from another address.
- **The organizer sees totals, never people.** No name, order or ticket of a buyer reaches the panel.
- **The pause is stored in PostgreSQL.** It works even while Redis is stopped. Whoever is already inside finishes the purchase.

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

The worker erases the name, the order code and the tickets 30 days after the event, and the ended sessions of organizers every hour. It works in small batches, so a large event or a locked order does not stop it. The API connects with a database user that cannot change the amount of an order or a payment, the accounts of organizers or the structure. It can add and remove events with their prices, because organizers publish them through it. The buyer code is stored only as a hash.

## How it runs in Kubernetes

```mermaid
flowchart LR
    People --> T[Traefik × 2]
    T --> W[Site × 2]
    T --> A[API × 2 to 6]
    W --> A
    H[Autoscaler] -.->|processor in use| A
    A --> P[(PostgreSQL)]
    A --> R[(Redis)]
    K[Worker × 2] --> P
    K <--> M[[RabbitMQ]]
    M <--> S[Payment simulator]
```

- **Copies arrive before the opening.** People waiting already use the processor of the API, so the line itself asks for more copies. They leave one by one when it gets calm.
- **A copy leaves without hanging up on anyone.** It stops receiving visitors, finishes what it started and then closes. The pages open their live channel again in another copy.
- **A copy is ready while it can answer, even without the database.** Otherwise every copy would leave at once, and people would see an error instead of an explanation. It only needs the database to start.
- **The worker has a fixed number of copies.** With 3,000 people, at most 4 payment requests waited, for less than a second. Scaling it would solve nothing.
- **Closed by default.** No container runs as root, writes to its own disk unless it is a database or a cache, or receives a token of the cluster unless it needs one. The entrance can read the passwords of the namespace, because Traefik requires it, but the network keeps it away from the databases. The databases only accept the programs that use them.
- **Passwords of the services are created inside the cluster** the first time, and never written in the repository. Only the demonstration organizer uses the same local password as above.

### Measured result

3,000 synthetic people and 1,000 seats, on one computer with a 6-core i7-8700K and 16 GB, which also ran the simulation. The numbers describe this computer, not a real server.

| | Normal sale | Services killed | Every copy replaced |
|---|---|---|---|
| Seats sold twice | 0 | 0 | 0 |
| Paid orders lost | 0 | 0 | 0 |
| Tickets sold | 1,000 | 1,000 | 1,000 |
| Requests that failed | 0 of 14,705 | 377 of 17,132, repeated until they worked | 0, in three sales in a row |
| 95% of the answers in up to | 82 ms | 919 ms | 240 to 389 ms |
| Copies of the API | 2 → 6 → 2 | 2 → 6 | 2 → 7 |

In the second sale, Redis, both workers, every copy of the API, RabbitMQ, PostgreSQL, the payment simulator and the entrance were killed without warning, one every 9 seconds. The check was also tested: with data damaged on purpose, it fails.

## Test

Requires the .NET 10 SDK and Docker. The tests use a real PostgreSQL, a real RabbitMQ and a real Redis.

```sh
cd backend
dotnet test --solution SeatRush.slnx
```

They include 100 people disputing one seat, overlapping groups, repeated clicks, approval and expiration at the same time, 160 people in line through two copies of the API, and a crowd paying while programs restart. With the containers running, `sh scripts/smoke-test.sh` also stops the database, Redis and RabbitMQ in the middle of a sale.

The site needs Node.js 24 and Google Chrome. The browser tests use the running containers and leave a few sold seats behind.

```sh
docker compose exec -T postgres psql -U postgres -d seatrush < web/e2e/prepare.sql
cd web
npm ci
npm run check
npm test
npm run e2e
```

They publish a show, follow its sale and pause it, recover from lost answers, closed connections and a second tab, wait in line and go in when called, buy tickets on a 320 px phone and with the keyboard alone, measure how fast a change reaches another screen, drop connections and answers, enlarge the text, look for accessibility problems with axe and open a room with 10,000 seats.

## Known limits

- The line knows a browser, not a person. Someone with several browsers has several places in it. A real sale would ask for an account or a document.
- If Redis loses its data, everyone enters the line again. Reservations and payments are not affected.
- The sale ends when the event starts. A reservation made before that cannot start a payment afterwards.
- A payment that never gets an answer stays as `requested` after its order expires. A real provider would need a daily check of these cases.
- Someone who knows the user name of an organizer can send wrong passwords and delay a new sign-in with that name. Sessions already open continue.
- The browser remembers a buyer for 24 hours after the last reservation or payment. Later, the tickets open with the private link of the order.
- The limit of commands per buyer is counted by each copy of the API, so it grows with the number of copies. The limit of sign-in attempts is shared.
- The cluster has one computer and one copy of each database. It shows recovery, not high availability: while PostgreSQL restarts, nobody buys.
- A published event cannot be edited, so nobody buys under one price and reads another. Before the opening it can be removed and published again.
- Starting the demonstration again gives its four events new dates, so the 30 days to erase their purchases also start again.
- The browser tests only use Google Chrome.
- The passwords and the pass key in `compose.yaml` are only for local use, and the ports only answer on this computer.

## License

[Apache 2.0](LICENSE)
