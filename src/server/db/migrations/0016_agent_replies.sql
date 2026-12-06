CREATE TABLE agent_replies (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL,
  job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,
  attempt_id TEXT REFERENCES job_attempts(id) ON DELETE CASCADE,
  slot_id TEXT,
  planning_activity_id TEXT,
  backend TEXT NOT NULL CHECK (backend IN ('pi', 'acp')),
  status TEXT NOT NULL CHECK (status IN ('streaming', 'complete', 'interrupted')),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX agent_replies_project_time ON agent_replies(project_id, created_at DESC);
