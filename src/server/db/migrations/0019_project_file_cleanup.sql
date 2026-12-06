-- Filesystem cleanup survives a restart after the project transaction commits.
CREATE TABLE project_file_cleanup (
  kind TEXT NOT NULL CHECK (kind IN ('blob','export','staging')),
  key TEXT NOT NULL,
  PRIMARY KEY (kind, key)
) STRICT;
