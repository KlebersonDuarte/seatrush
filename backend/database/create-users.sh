#!/bin/sh
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner_password="$OWNER_PASSWORD" -v app_password="$APP_PASSWORD" <<'SQL'
CREATE ROLE seatrush_owner LOGIN PASSWORD :'owner_password';
CREATE ROLE seatrush_app LOGIN PASSWORD :'app_password';

CREATE DATABASE seatrush OWNER seatrush_owner;
REVOKE ALL ON DATABASE seatrush FROM PUBLIC;
GRANT CONNECT ON DATABASE seatrush TO seatrush_app;

\connect seatrush
ALTER SCHEMA public OWNER TO seatrush_owner;
GRANT USAGE ON SCHEMA public TO seatrush_app;
SQL
