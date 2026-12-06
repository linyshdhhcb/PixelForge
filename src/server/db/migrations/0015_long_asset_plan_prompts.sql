ALTER TABLE asset_plans ADD COLUMN prompt_text TEXT CHECK (prompt_text IS NULL OR length(prompt_text) >= 1);
UPDATE asset_plans SET prompt_text = prompt WHERE prompt IS NOT NULL;
ALTER TABLE asset_plans DROP COLUMN prompt;
ALTER TABLE asset_plans RENAME COLUMN prompt_text TO prompt;
