CREATE TABLE runtime_configurations (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL
) STRICT;

CREATE TABLE runtime_preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision_id TEXT NOT NULL REFERENCES runtime_configurations(id)
) STRICT;

ALTER TABLE asset_plans ADD COLUMN execution_id TEXT REFERENCES runtime_configurations(id);
