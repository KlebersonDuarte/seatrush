LOCK TABLE payments IN ACCESS EXCLUSIVE MODE;

UPDATE payments SET scenario = 'silent'
WHERE scenario NOT IN ('approve', 'decline', 'repeat', 'late', 'silent');

ALTER TABLE payments ADD CONSTRAINT payments_scenario_check
    CHECK (scenario IN ('approve', 'decline', 'repeat', 'late', 'silent'));
