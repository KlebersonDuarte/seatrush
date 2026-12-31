ALTER TABLE events ADD COLUMN artwork text NOT NULL DEFAULT 'beams'
    CHECK (artwork IN ('beams', 'signal', 'moons', 'ghostlight'));
