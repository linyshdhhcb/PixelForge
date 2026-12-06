CREATE TABLE workspace_batches (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  state TEXT NOT NULL CHECK (state IN ('draft', 'confirmed', 'cancelled')),
  public_proxy INTEGER NOT NULL CHECK (public_proxy IN (0, 1)),
  trace_id TEXT NOT NULL,
  last_error_json TEXT,
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  UNIQUE (id, project_id),
  UNIQUE (project_id, digest)
) STRICT;

CREATE INDEX workspace_batches_project ON workspace_batches(project_id, created_at DESC);

CREATE TABLE workspace_batch_jobs (
  batch_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
  PRIMARY KEY (batch_id, ordinal),
  FOREIGN KEY (batch_id, project_id) REFERENCES workspace_batches(id, project_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE workspace_revision_plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL,
  source_revision_id TEXT NOT NULL,
  candidate_revision_id TEXT,
  execution_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  job_id TEXT UNIQUE REFERENCES jobs(id),
  created_at TEXT NOT NULL,
  UNIQUE (project_id, digest),
  FOREIGN KEY (asset_id, project_id) REFERENCES assets(id, project_id),
  FOREIGN KEY (source_revision_id, project_id) REFERENCES asset_revisions(id, project_id),
  FOREIGN KEY (candidate_revision_id, project_id) REFERENCES asset_revisions(id, project_id)
) STRICT;

CREATE INDEX workspace_revision_plans_asset ON workspace_revision_plans(project_id, asset_id, created_at DESC);
