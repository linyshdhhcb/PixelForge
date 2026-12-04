CREATE TABLE pixelbolt_recipes (
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  recipe_json TEXT NOT NULL CHECK (json_valid(recipe_json)),
  PRIMARY KEY (project_id, digest)
) STRICT;
