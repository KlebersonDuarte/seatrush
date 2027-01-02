ALTER TABLE event_counters ADD CHECK (public_total <= 10000);
