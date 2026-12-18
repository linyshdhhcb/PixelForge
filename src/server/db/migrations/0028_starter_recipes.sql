-- Package identity is independent of local project IDs. Removing a copy permits a fresh import.
CREATE TABLE recipe_imports (
 digest TEXT PRIMARY KEY CHECK(length(digest)=64),
 project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
 created_at TEXT NOT NULL
) STRICT;
CREATE TABLE recipe_drafts (
 id TEXT PRIMARY KEY,
 source_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 source_revision_id TEXT NOT NULL,
 request TEXT NOT NULL,
 created_at TEXT NOT NULL,
 FOREIGN KEY(source_revision_id,source_project_id) REFERENCES asset_revisions(id,project_id) ON DELETE CASCADE
) STRICT;
