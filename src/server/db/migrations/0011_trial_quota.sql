CREATE TABLE trial_counters (
  key TEXT PRIMARY KEY,
  units INTEGER NOT NULL CHECK (units >= 0)
) STRICT;
