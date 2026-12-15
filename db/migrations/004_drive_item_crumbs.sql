-- Replace the flat text path on drive_items with structured breadcrumbs.
-- Idempotent: fresh databases already get these columns from 001.
ALTER TABLE drive_items DROP COLUMN IF EXISTS path;
ALTER TABLE drive_items ADD COLUMN IF NOT EXISTS depth INTEGER NOT NULL DEFAULT 1;
ALTER TABLE drive_items ADD COLUMN IF NOT EXISTS crumbs JSONB NOT NULL DEFAULT '[]'::jsonb;
