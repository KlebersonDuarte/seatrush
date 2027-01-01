CREATE TABLE organizers (
    id uuid PRIMARY KEY DEFAULT uuidv7(),
    username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,39}$'),
    password_hash text NOT NULL
);

CREATE TABLE organizer_sessions (
    code_hash bytea PRIMARY KEY CHECK (length(code_hash) = 32),
    organizer_id uuid NOT NULL REFERENCES organizers ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE INDEX organizer_sessions_by_organizer ON organizer_sessions (organizer_id);

ALTER TABLE events
    ADD organizer_id uuid REFERENCES organizers,
    ADD entry_paused boolean NOT NULL DEFAULT false;

CREATE INDEX events_by_organizer ON events (organizer_id);
CREATE INDEX events_by_room ON events (room_id, starts_at);
CREATE INDEX orders_by_event ON orders (event_id);

GRANT SELECT ON organizers TO seatrush_app;
GRANT SELECT, INSERT, DELETE ON organizer_sessions TO seatrush_app;
GRANT INSERT (id, room_id, name, artwork, admission_limit, sales_open_at, starts_at, organizer_id) ON events TO seatrush_app;
GRANT UPDATE (sales_open_at, entry_paused), DELETE ON events TO seatrush_app;
GRANT INSERT, DELETE ON price_areas TO seatrush_app;
GRANT INSERT (event_id, public_total, half_reserved), DELETE ON event_counters TO seatrush_app;
