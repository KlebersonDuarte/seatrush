INSERT INTO rooms (id, name, city) VALUES
    ('0a000000-0000-4000-8000-000000000001', 'Aurora Hall', 'São Paulo'),
    ('0a000000-0000-4000-8000-000000000002', 'Lantern Studio', 'Curitiba')
ON CONFLICT (id) DO NOTHING;

INSERT INTO seats (room_id, area, row_label, number)
SELECT layout.room_id::uuid, layout.area, chr(64 + row_position), number
FROM (VALUES
    ('0a000000-0000-4000-8000-000000000001', 'Floor', 12, 20),
    ('0a000000-0000-4000-8000-000000000001', 'Balcony', 5, 16),
    ('0a000000-0000-4000-8000-000000000002', 'Floor', 5, 8)
) AS layout (room_id, area, rows, seats_per_row),
    generate_series(1, layout.rows) AS row_position,
    generate_series(1, layout.seats_per_row) AS number
ON CONFLICT (room_id, area, row_label, number) DO NOTHING;

INSERT INTO events (id, room_id, name, sales_open_at, starts_at) VALUES
    ('0e000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000001',
     'Midnight Signal', now() - interval '1 day', now() + interval '30 days'),
    ('0e000000-0000-4000-8000-000000000002', '0a000000-0000-4000-8000-000000000001',
     'Paper Moons Orchestra', now() + interval '7 days', now() + interval '45 days'),
    ('0e000000-0000-4000-8000-000000000003', '0a000000-0000-4000-8000-000000000002',
     'The Last Rehearsal', now() - interval '20 days', now() + interval '1 day')
ON CONFLICT (id) DO UPDATE SET sales_open_at = excluded.sales_open_at, starts_at = excluded.starts_at;

INSERT INTO price_areas (event_id, area, full_price_cents) VALUES
    ('0e000000-0000-4000-8000-000000000001', 'Floor', 24000),
    ('0e000000-0000-4000-8000-000000000001', 'Balcony', 15000),
    ('0e000000-0000-4000-8000-000000000002', 'Floor', 18000),
    ('0e000000-0000-4000-8000-000000000002', 'Balcony', 9000),
    ('0e000000-0000-4000-8000-000000000003', 'Floor', 6000)
ON CONFLICT (event_id, area) DO NOTHING;

SELECT create_event_counters(id) FROM events;
