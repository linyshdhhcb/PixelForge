CREATE TABLE asset_plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  style_revision_id TEXT NOT NULL,
  previous_id TEXT,
  locale TEXT NOT NULL CHECK (locale IN ('zh-CN', 'en')),
  model_id TEXT,
  model_fingerprint TEXT,
  plan_json TEXT NOT NULL CHECK (json_valid(plan_json)),
  created_at TEXT NOT NULL,
  UNIQUE (id, project_id),
  FOREIGN KEY (style_revision_id, project_id) REFERENCES style_revisions (id, project_id),
  FOREIGN KEY (previous_id, project_id) REFERENCES asset_plans (id, project_id)
) STRICT;

CREATE TABLE asset_plan_outputs (
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  revision_id TEXT NOT NULL,
  output_json TEXT NOT NULL CHECK (json_valid(output_json)),
  PRIMARY KEY (project_id, digest),
  FOREIGN KEY (revision_id, project_id) REFERENCES asset_revisions (id, project_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE asset_plan_events (
  seq INTEGER PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  slot_id TEXT,
  details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX asset_plan_events_job_seq ON asset_plan_events (job_id, seq);
