ALTER TABLE asset_plans ADD COLUMN prompt TEXT CHECK (prompt IS NULL OR length(prompt) BETWEEN 1 AND 1200);
CREATE INDEX asset_plans_by_project_time ON asset_plans (project_id, created_at DESC);
