ALTER TABLE job_parts ADD COLUMN execution_state TEXT;
ALTER TABLE job_parts ADD COLUMN execution_stage TEXT;
ALTER TABLE job_parts ADD COLUMN dependency_json TEXT CHECK (dependency_json IS NULL OR json_valid(dependency_json));
ALTER TABLE job_parts ADD COLUMN wait_for TEXT;
ALTER TABLE job_parts ADD COLUMN retry_at TEXT;
ALTER TABLE jobs ADD COLUMN production_wait INTEGER NOT NULL DEFAULT 0;
ALTER TABLE worker_heartbeats ADD COLUMN generation_concurrency INTEGER;
ALTER TABLE workspace_batches ADD COLUMN scheduled_at TEXT;

CREATE TABLE generation_permits (
  job_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  attempt_id TEXT NOT NULL REFERENCES job_attempts(id) ON DELETE CASCADE,
  PRIMARY KEY(job_id, part_key),
  FOREIGN KEY(job_id, part_key) REFERENCES job_parts(job_id, part_key) ON DELETE CASCADE
) STRICT;
CREATE TABLE generation_keys (
  project_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  job_id TEXT NOT NULL,
  part_key TEXT NOT NULL,
  PRIMARY KEY(project_id, digest),
  FOREIGN KEY(job_id, part_key) REFERENCES job_parts(job_id, part_key) ON DELETE CASCADE
) STRICT;
CREATE INDEX generation_keys_owner ON generation_keys(job_id,part_key);
CREATE TABLE generation_backoff (scope TEXT PRIMARY KEY, retry_at TEXT NOT NULL) STRICT;
CREATE TABLE acp_session_leases (identity TEXT PRIMARY KEY, token TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT;

ALTER TABLE job_parts ADD COLUMN accounted_bytes INTEGER CHECK(accounted_bytes>=0);
ALTER TABLE workspace_batches ADD COLUMN progress_json TEXT;
ALTER TABLE workspace_batches ADD COLUMN concurrency_peak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN batch_resume INTEGER NOT NULL DEFAULT 0;
CREATE TABLE generation_runtime (
  id INTEGER PRIMARY KEY CHECK(id=1),
  concurrency INTEGER NOT NULL CHECK(concurrency BETWEEN 1 AND 16)
) STRICT;

ALTER TABLE workspace_batches ADD COLUMN schedule_dirty INTEGER NOT NULL DEFAULT 1;
CREATE TRIGGER batch_wake_on_publication AFTER UPDATE OF processed_json ON job_parts
WHEN json_extract(NEW.processed_json,'$.output.revisionId') IS NOT NULL AND
  json_extract(NEW.processed_json,'$.output.revisionId') IS NOT json_extract(OLD.processed_json,'$.output.revisionId')
BEGIN
  UPDATE workspace_batches SET schedule_dirty=1 WHERE id IN (
    SELECT batch_id FROM workspace_batch_jobs WHERE job_id=NEW.job_id
  );
END;
CREATE TRIGGER batch_wake_on_job_state AFTER UPDATE OF state ON jobs
WHEN NEW.state <> OLD.state
BEGIN
  UPDATE workspace_batches SET schedule_dirty=1 WHERE id IN (
    SELECT batch_id FROM workspace_batch_jobs WHERE job_id=NEW.id
  );
END;
