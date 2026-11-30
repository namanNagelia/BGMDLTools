-- Track which wave a renouncement happened in; earlier-wave renouncements are
-- permanent. Existing renouncements are treated as wave 1. Safe to re-run.
BEGIN;

ALTER TABLE free_agents ADD COLUMN IF NOT EXISTS renounced_wave integer;
UPDATE free_agents SET renounced_wave = 1 WHERE renounced AND renounced_wave IS NULL;

COMMIT;
