-- A snapshot and all candidate pointers live together. The active pointer has an ABA fence.
CREATE TABLE revision_sets (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 base_id TEXT,
 base_epoch INTEGER NOT NULL,
 digest TEXT NOT NULL,
 input_json TEXT NOT NULL,
 execution_id TEXT NOT NULL,
 job_id TEXT NOT NULL,
 manifest_json TEXT,
 created_at TEXT NOT NULL,
 UNIQUE(project_id,digest)
);
CREATE INDEX revision_sets_project ON revision_sets(project_id,created_at);
CREATE TABLE revision_set_heads (
 project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
 active_id TEXT NOT NULL,
 epoch INTEGER NOT NULL
);
CREATE TABLE revision_set_actions (
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 epoch INTEGER NOT NULL,
 previous_id TEXT,
 active_id TEXT NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY(project_id,epoch)
);
