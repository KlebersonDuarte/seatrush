ALTER TABLE event_counters RENAME COLUMN full_taken TO general_taken;

ALTER TABLE order_seats DROP CONSTRAINT order_seats_price_type_check;
ALTER TABLE order_seats ADD CONSTRAINT order_seats_price_type_check
    CHECK (price_type IN ('full', 'half', 'senior'));
ALTER TABLE seat_allocations DROP CONSTRAINT seat_allocations_price_type_check;
ALTER TABLE seat_allocations ADD CONSTRAINT seat_allocations_price_type_check
    CHECK (price_type IN ('full', 'half', 'senior'));

ALTER TABLE orders
    ADD COLUMN access_code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    ADD COLUMN buyer_name text CHECK (length(buyer_name) BETWEEN 1 AND 100),
    ADD COLUMN paid_at timestamptz,
    ADD COLUMN erased_at timestamptz;
ALTER TABLE orders DROP CONSTRAINT orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check
    CHECK (status IN ('reserved', 'paying', 'paid', 'released', 'expired', 'cancelled'));
ALTER TABLE orders ADD CONSTRAINT orders_paid_have_a_date
    CHECK (status NOT IN ('paid', 'cancelled') OR paid_at IS NOT NULL);

DROP INDEX orders_one_reservation_per_buyer;
CREATE UNIQUE INDEX orders_one_reservation_per_buyer ON orders (event_id, buyer_hash)
    WHERE status IN ('reserved', 'paying');
DROP INDEX orders_reserved_by_expiration;
CREATE INDEX orders_open_by_expiration ON orders (expires_at) WHERE status IN ('reserved', 'paying');
CREATE INDEX orders_by_buyer ON orders (buyer_hash);

CREATE TABLE payments (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    order_id uuid NOT NULL REFERENCES orders,
    idempotency_key uuid NOT NULL,
    amount_cents int NOT NULL CHECK (amount_cents > 0),
    scenario text NOT NULL,
    status text NOT NULL
        CHECK (status IN ('requested', 'approved', 'declined', 'not_sent', 'refunding', 'refunded')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (order_id, idempotency_key)
);

CREATE UNIQUE INDEX payments_one_charge_per_order ON payments (order_id) WHERE status IN ('requested', 'approved');

CREATE TABLE outbox (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    payment_id uuid NOT NULL REFERENCES payments,
    action text NOT NULL CHECK (action IN ('charge', 'refund')),
    UNIQUE (payment_id, action)
);

CREATE TABLE tickets (
    event_id uuid NOT NULL REFERENCES events,
    seat_id uuid NOT NULL REFERENCES seats,
    order_id uuid NOT NULL REFERENCES orders,
    code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    PRIMARY KEY (event_id, seat_id)
);

CREATE INDEX tickets_by_order ON tickets (order_id);

CREATE FUNCTION cancellation_deadline(paid_at timestamptz, starts_at timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
    SELECT least(
        starts_at,
        ((paid_at AT TIME ZONE 'America/Sao_Paulo')::date + 8)::timestamp AT TIME ZONE 'America/Sao_Paulo')
$$;

GRANT UPDATE (expires_at, buyer_name, paid_at, buyer_hash, access_code, erased_at) ON orders TO seatrush_app;
GRANT SELECT, INSERT ON payments TO seatrush_app;
GRANT UPDATE (status) ON payments TO seatrush_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON outbox TO seatrush_app;
GRANT SELECT, INSERT, DELETE ON tickets TO seatrush_app;
