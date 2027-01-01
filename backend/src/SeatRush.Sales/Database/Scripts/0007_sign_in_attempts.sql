CREATE TABLE sign_in_attempts (
    username text PRIMARY KEY,
    forgotten_at timestamptz NOT NULL
);

CREATE INDEX sign_in_attempts_by_time ON sign_in_attempts (forgotten_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON sign_in_attempts TO seatrush_app;
