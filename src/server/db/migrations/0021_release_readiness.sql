CREATE TABLE release_inventories (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  style_revision_id TEXT NOT NULL REFERENCES style_revisions(id),
  shared_brief TEXT NOT NULL,
  locale TEXT NOT NULL,
  production_mode TEXT NOT NULL CHECK(production_mode IN ('agent','image')),
  expected_count INTEGER NOT NULL CHECK(expected_count BETWEEN 1 AND 3000)
) STRICT;

CREATE TABLE release_groups (
  project_id TEXT NOT NULL REFERENCES release_inventories(project_id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  plan_id TEXT REFERENCES asset_plans(id) ON DELETE CASCADE,
  batch_id TEXT REFERENCES workspace_batches(id) ON DELETE CASCADE,
  export_id TEXT REFERENCES exports(id) ON DELETE SET NULL,
  lock_token TEXT,
  lock_at TEXT,
  error_code TEXT,
  PRIMARY KEY(project_id,number)
) STRICT;

CREATE TABLE release_items (
  project_id TEXT NOT NULL,
  group_number INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  brief TEXT NOT NULL,
  PRIMARY KEY(project_id,key),
  UNIQUE(project_id,ordinal),
  FOREIGN KEY(project_id,group_number) REFERENCES release_groups(project_id,number) ON DELETE CASCADE
) STRICT;
CREATE INDEX release_items_group ON release_items(project_id,group_number,ordinal);

CREATE TABLE release_slots (
  project_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  slot_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  PRIMARY KEY(project_id,slot_id),
  FOREIGN KEY(project_id,item_key) REFERENCES release_items(project_id,key) ON DELETE CASCADE
) STRICT;

CREATE TABLE release_art_reviews (
  revision_id TEXT PRIMARY KEY REFERENCES asset_revisions(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK(decision IN ('approved','rework')),
  scores_json TEXT NOT NULL CHECK(json_valid(scores_json)),
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
