INSERT INTO rooms (id, name, city)
VALUES ('0a000000-0000-4000-8000-0000000000aa', 'Synthetic Arena', 'São Paulo')
ON CONFLICT DO NOTHING;

INSERT INTO seats (room_id, area, row_label, number)
SELECT '0a000000-0000-4000-8000-0000000000aa', 'Floor', 'R' || row_position, number
FROM generate_series(1, 100) AS row_position, generate_series(1, 100) AS number
ORDER BY row_position, number
ON CONFLICT DO NOTHING;

INSERT INTO events (id, room_id, name, sales_open_at, starts_at)
VALUES ('0e000000-0000-4000-8000-0000000000aa', '0a000000-0000-4000-8000-0000000000aa', 'Ten Thousand Seats',
        now() - interval '1 day', now() + interval '20 days')
ON CONFLICT DO NOTHING;

INSERT INTO price_areas (event_id, area, full_price_cents)
VALUES ('0e000000-0000-4000-8000-0000000000aa', 'Floor', 10000)
ON CONFLICT DO NOTHING;

SELECT create_event_counters('0e000000-0000-4000-8000-0000000000aa');

UPDATE events SET admission_limit = 1000 WHERE id = '0e000000-0000-4000-8000-000000000001';

INSERT INTO rooms (id, name, city)
VALUES ('0a000000-0000-4000-8000-0000000000bb', 'Narrow Door', 'São Paulo')
ON CONFLICT DO NOTHING;

INSERT INTO seats (room_id, area, row_label, number)
SELECT '0a000000-0000-4000-8000-0000000000bb', 'Floor', 'A', number FROM generate_series(1, 10) AS number
ON CONFLICT DO NOTHING;

INSERT INTO events (id, room_id, name, admission_limit, sales_open_at, starts_at)
VALUES ('0e000000-0000-4000-8000-0000000000bb', '0a000000-0000-4000-8000-0000000000bb', 'One at a Time', 1,
        now() - interval '1 day', now() + interval '20 days')
ON CONFLICT DO NOTHING;

INSERT INTO price_areas (event_id, area, full_price_cents)
VALUES ('0e000000-0000-4000-8000-0000000000bb', 'Floor', 10000)
ON CONFLICT DO NOTHING;

SELECT create_event_counters('0e000000-0000-4000-8000-0000000000bb');
