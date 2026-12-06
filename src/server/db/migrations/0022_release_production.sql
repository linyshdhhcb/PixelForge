ALTER TABLE release_inventories ADD COLUMN auto_run INTEGER NOT NULL DEFAULT 0 CHECK(auto_run IN (0,1));
ALTER TABLE release_inventories ADD COLUMN execution_id TEXT REFERENCES runtime_configurations(id);
ALTER TABLE release_inventories ADD COLUMN trace_id TEXT;
ALTER TABLE release_inventories ADD COLUMN dispatched_at TEXT;
ALTER TABLE release_inventories ADD COLUMN submission_digest TEXT;
ALTER TABLE release_groups ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE release_groups ADD COLUMN next_attempt_at TEXT;
ALTER TABLE release_items ADD COLUMN dependencies_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(dependencies_json));
