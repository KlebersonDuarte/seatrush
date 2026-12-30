CREATE TABLE rooms (
    id uuid PRIMARY KEY,
    name text NOT NULL,
    city text NOT NULL
);

CREATE TABLE seats (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    room_id uuid NOT NULL REFERENCES rooms,
    area text NOT NULL,
    row_label text NOT NULL,
    number int NOT NULL CHECK (number > 0),
    UNIQUE (room_id, area, row_label, number)
);

CREATE TABLE events (
    id uuid PRIMARY KEY,
    room_id uuid NOT NULL REFERENCES rooms,
    name text NOT NULL,
    sales_open_at timestamptz NOT NULL,
    starts_at timestamptz NOT NULL,
    CHECK (sales_open_at < starts_at)
);

CREATE TABLE price_areas (
    event_id uuid NOT NULL REFERENCES events,
    area text NOT NULL,
    full_price_cents int NOT NULL CHECK (full_price_cents > 0),
    PRIMARY KEY (event_id, area)
);

CREATE TABLE event_counters (
    event_id uuid PRIMARY KEY REFERENCES events,
    public_total int NOT NULL,
    half_reserved int NOT NULL,
    half_taken int NOT NULL DEFAULT 0 CHECK (half_taken >= 0),
    full_taken int NOT NULL DEFAULT 0 CHECK (full_taken >= 0),
    CHECK (half_taken <= half_reserved),
    CHECK (half_taken + full_taken <= public_total)
);

CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    event_id uuid NOT NULL REFERENCES events,
    buyer_hash bytea NOT NULL CHECK (length(buyer_hash) = 32),
    status text NOT NULL CHECK (status IN ('reserved', 'released', 'expired')),
    total_cents int NOT NULL CHECK (total_cents > 0),
    created_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX orders_one_reservation_per_buyer ON orders (event_id, buyer_hash) WHERE status = 'reserved';
CREATE INDEX orders_reserved_by_expiration ON orders (expires_at) WHERE status = 'reserved';

CREATE TABLE order_seats (
    order_id uuid NOT NULL REFERENCES orders,
    seat_id uuid NOT NULL REFERENCES seats,
    price_type text NOT NULL CHECK (price_type IN ('full', 'half')),
    price_cents int NOT NULL CHECK (price_cents > 0),
    PRIMARY KEY (order_id, seat_id)
);

CREATE TABLE seat_allocations (
    event_id uuid NOT NULL REFERENCES events,
    seat_id uuid NOT NULL REFERENCES seats,
    order_id uuid NOT NULL REFERENCES orders,
    price_type text NOT NULL CHECK (price_type IN ('full', 'half')),
    status text NOT NULL CHECK (status IN ('held', 'sold')),
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (event_id, seat_id)
);

CREATE INDEX seat_allocations_by_order ON seat_allocations (order_id);

CREATE FUNCTION create_event_counters(new_event uuid) RETURNS void
LANGUAGE sql AS $$
    INSERT INTO event_counters (event_id, public_total, half_reserved)
    SELECT e.id, count(*), ceil(count(*) * 0.4)
    FROM events e
    JOIN price_areas p ON p.event_id = e.id
    JOIN seats s ON s.room_id = e.room_id AND s.area = p.area
    WHERE e.id = new_event
    GROUP BY e.id
    ON CONFLICT (event_id) DO NOTHING
$$;

GRANT SELECT ON rooms, seats, events, price_areas, event_counters TO seatrush_app;
GRANT UPDATE (half_taken, full_taken) ON event_counters TO seatrush_app;
GRANT SELECT, INSERT ON orders, order_seats TO seatrush_app;
GRANT UPDATE (status) ON orders TO seatrush_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON seat_allocations TO seatrush_app;
