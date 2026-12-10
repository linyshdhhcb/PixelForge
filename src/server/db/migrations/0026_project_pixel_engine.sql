ALTER TABLE projects ADD COLUMN pixel_engine_preference TEXT NOT NULL DEFAULT 'auto'
  CHECK (pixel_engine_preference IN ('auto', 'pixelbolt', 'aseprite'));
