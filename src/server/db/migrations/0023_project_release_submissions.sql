CREATE TABLE project_release_submissions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  request_digest TEXT NOT NULL
) STRICT;
