ALTER TABLE job_attempts ADD COLUMN execution_duration_ms INTEGER CHECK (execution_duration_ms >= 0);
ALTER TABLE jobs ADD COLUMN execution_duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (execution_duration_ms >= 0);
ALTER TABLE jobs ADD COLUMN execution_started_at TEXT;
ALTER TABLE jobs ADD COLUMN execution_ended_at TEXT;

-- Recovered attempts stop counting at lease expiry, even when discovered much later.
UPDATE job_attempts SET execution_duration_ms = MAX(0, CAST(ROUND(1000 * (
  unixepoch(CASE WHEN outcome = 'lease_expired' THEN MIN(lease_expires_at, finished_at) ELSE finished_at END, 'subsec')
  - unixepoch(started_at, 'subsec'))) AS INTEGER))
WHERE finished_at IS NOT NULL;

UPDATE jobs SET (execution_duration_ms, execution_started_at, execution_ended_at) = (
  SELECT COALESCE(SUM(execution_duration_ms), 0), MIN(started_at),
    MAX(CASE WHEN outcome = 'lease_expired' THEN MIN(lease_expires_at, finished_at) ELSE finished_at END)
  FROM job_attempts WHERE job_id = jobs.id
);

CREATE TRIGGER job_execution_starts AFTER INSERT ON job_attempts
BEGIN
  UPDATE jobs SET execution_started_at = COALESCE(execution_started_at, NEW.started_at) WHERE id = NEW.job_id;
END;

CREATE TRIGGER job_execution_finishes AFTER UPDATE OF finished_at ON job_attempts
WHEN OLD.finished_at IS NULL AND NEW.finished_at IS NOT NULL
BEGIN
  UPDATE job_attempts SET execution_duration_ms = MAX(0, CAST(ROUND(1000 * (
    unixepoch(CASE WHEN NEW.outcome = 'lease_expired' THEN MIN(NEW.lease_expires_at, NEW.finished_at) ELSE NEW.finished_at END, 'subsec')
    - unixepoch(NEW.started_at, 'subsec'))) AS INTEGER)) WHERE id = NEW.id;
  UPDATE jobs SET execution_duration_ms = execution_duration_ms + (SELECT execution_duration_ms FROM job_attempts WHERE id = NEW.id),
    execution_ended_at = CASE WHEN NEW.outcome = 'lease_expired' THEN MIN(NEW.lease_expires_at, NEW.finished_at) ELSE NEW.finished_at END
  WHERE id = NEW.job_id;
END;
