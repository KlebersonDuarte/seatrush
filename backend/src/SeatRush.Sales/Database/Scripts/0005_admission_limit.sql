ALTER TABLE events ADD admission_limit int CHECK (admission_limit > 0);
