INSERT INTO rooms (id, name, city) VALUES
    ('0a000000-0000-4000-8000-000000000001', 'Aurora Hall', 'São Paulo'),
    ('0a000000-0000-4000-8000-000000000002', 'Lantern Studio', 'Curitiba'),
    ('0a000000-0000-4000-8000-000000000003', 'Harbor Theater', 'Recife')
ON CONFLICT (id) DO NOTHING;

INSERT INTO seats (room_id, area, row_label, number)
SELECT layout.room_id::uuid, layout.area, chr(64 + row_position), number
FROM (VALUES
    ('0a000000-0000-4000-8000-000000000001', 'Floor', 12, 20),
    ('0a000000-0000-4000-8000-000000000001', 'Balcony', 5, 16),
    ('0a000000-0000-4000-8000-000000000002', 'Floor', 5, 8),
    ('0a000000-0000-4000-8000-000000000003', 'Floor', 20, 30),
    ('0a000000-0000-4000-8000-000000000003', 'Mezzanine', 10, 24),
    ('0a000000-0000-4000-8000-000000000003', 'Balcony', 8, 20)
) AS layout (room_id, area, rows, seats_per_row),
    generate_series(1, layout.rows) AS row_position,
    generate_series(1, layout.seats_per_row) AS number
ON CONFLICT (room_id, area, row_label, number) DO NOTHING;

INSERT INTO events (id, room_id, name, artwork, admission_limit, organizer_id, sales_open_at, starts_at)
SELECT show.id::uuid, show.room_id::uuid, show.name, show.artwork, show.admission_limit,
       (SELECT id FROM organizers WHERE username = 'demo'),
       now() + show.opens_in::interval,
       (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') + show.starts::interval) AT TIME ZONE 'America/Sao_Paulo'
FROM (VALUES
    ('0e000000-0000-4000-8000-000000000001', '0a000000-0000-4000-8000-000000000001',
     'Midnight Signal', 'signal', 50, '-1 day', '30 days 21 hours'),
    ('0e000000-0000-4000-8000-000000000002', '0a000000-0000-4000-8000-000000000001',
     'Paper Moons Orchestra', 'moons', 50, '7 days', '45 days 20 hours'),
    ('0e000000-0000-4000-8000-000000000003', '0a000000-0000-4000-8000-000000000002',
     'The Last Rehearsal', 'ghostlight', NULL, '-20 days', '1 day 19 hours'),
    ('0e000000-0000-4000-8000-000000000004', '0a000000-0000-4000-8000-000000000002',
     'Doors at Nine', 'beams', 3, '3 minutes', '20 days 21 hours')
) AS show (id, room_id, name, artwork, admission_limit, opens_in, starts)
ON CONFLICT (id) DO UPDATE SET artwork = excluded.artwork,
    admission_limit = excluded.admission_limit, entry_paused = false,
    organizer_id = coalesce(excluded.organizer_id, events.organizer_id), sales_open_at = excluded.sales_open_at, starts_at = excluded.starts_at;

INSERT INTO price_areas (event_id, area, full_price_cents) VALUES
    ('0e000000-0000-4000-8000-000000000001', 'Floor', 24000),
    ('0e000000-0000-4000-8000-000000000001', 'Balcony', 15000),
    ('0e000000-0000-4000-8000-000000000002', 'Floor', 18000),
    ('0e000000-0000-4000-8000-000000000002', 'Balcony', 9000),
    ('0e000000-0000-4000-8000-000000000003', 'Floor', 6000),
    ('0e000000-0000-4000-8000-000000000004', 'Floor', 8000)
ON CONFLICT (event_id, area) DO NOTHING;

SELECT create_event_counters(id) FROM events;
