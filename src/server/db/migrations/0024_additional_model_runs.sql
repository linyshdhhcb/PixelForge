ALTER TABLE jobs ADD COLUMN additional_model_runs INTEGER NOT NULL DEFAULT 0 CHECK (additional_model_runs >= 0);
