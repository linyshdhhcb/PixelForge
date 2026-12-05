ALTER TABLE asset_plans ADD COLUMN trace_id TEXT;
ALTER TABLE jobs ADD COLUMN trace_id TEXT;

UPDATE asset_plans SET trace_id = lower(hex(randomblob(16)));
UPDATE jobs SET trace_id = COALESCE(
  (SELECT p.trace_id FROM asset_plans p
   WHERE p.id = json_extract(jobs.request_json, '$.planId') AND p.project_id = jobs.project_id),
  lower(hex(randomblob(16)))
);

CREATE TABLE observability_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
  name TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('api', 'agent', 'worker', 'system')),
  trace_id TEXT NOT NULL,
  request_id TEXT,
  project_id TEXT,
  plan_id TEXT,
  job_id TEXT,
  attempt_id TEXT,
  worker_id TEXT,
  slot_id TEXT,
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  attributes_json TEXT NOT NULL CHECK (json_valid(attributes_json))
) STRICT;
CREATE INDEX observability_project_cursor ON observability_events(project_id, id);
CREATE INDEX observability_trace_cursor ON observability_events(trace_id, id);
CREATE INDEX observability_request_cursor ON observability_events(request_id, id) WHERE request_id IS NOT NULL;
CREATE INDEX observability_job_cursor ON observability_events(job_id, id);
CREATE INDEX observability_time ON observability_events(occurred_at);

INSERT INTO observability_events
  (occurred_at, level, name, source, trace_id, project_id, plan_id, job_id, slot_id, attributes_json)
SELECT e.created_at,
  CASE WHEN e.kind IN ('slot.failed', 'slot.qa_failed') THEN 'error'
       WHEN e.kind = 'slot.needs_attention' THEN 'warn' ELSE 'info' END,
  e.kind,
  CASE WHEN e.kind = 'plan.confirmed' THEN 'api' ELSE 'worker' END,
  j.trace_id, j.project_id, json_extract(j.request_json, '$.planId'), e.job_id, e.slot_id,
  json_object('historical', json('true'))
FROM asset_plan_events e JOIN jobs j ON j.id = e.job_id
WHERE e.kind IN ('plan.confirmed', 'slot.started', 'slot.recipe_saved', 'slot.recipe_reused', 'slot.reused',
  'slot.published', 'slot.failed', 'slot.qa_failed', 'slot.needs_attention', 'run.completed')
ORDER BY e.seq;
