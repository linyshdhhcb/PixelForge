ALTER TABLE release_groups ADD COLUMN replan_requested INTEGER NOT NULL DEFAULT 0 CHECK(replan_requested IN (0,1));
ALTER TABLE release_slots ADD COLUMN batch_id TEXT REFERENCES workspace_batches(id) ON DELETE CASCADE;

UPDATE release_slots AS s SET batch_id=(
  SELECT g.batch_id FROM release_items i JOIN release_groups g ON g.project_id=i.project_id AND g.number=i.group_number
  WHERE i.project_id=s.project_id AND i.key=s.item_key
) WHERE s.ordinal>=0;
