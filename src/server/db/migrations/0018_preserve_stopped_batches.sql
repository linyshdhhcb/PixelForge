-- A batch already stopped for operator review on v16 must stay stopped on upgrade.
-- Explicit recovery marks it dirty, as does publication from any still-active job.
UPDATE workspace_batches AS b SET schedule_dirty=0
WHERE b.state='confirmed' AND b.confirmed_at <= (SELECT applied_at FROM schema_migrations WHERE version=17)
  AND EXISTS (SELECT 1 FROM workspace_batch_jobs x JOIN jobs j ON j.id=x.job_id
    WHERE x.batch_id=b.id AND j.state IN ('failed','needs_attention','cancelled'))
  AND NOT EXISTS (SELECT 1 FROM workspace_batch_jobs x JOIN jobs j ON j.id=x.job_id
    WHERE x.batch_id=b.id AND (j.state IN ('running','queued') OR
      j.updated_at > (SELECT applied_at FROM schema_migrations WHERE version=17)));
