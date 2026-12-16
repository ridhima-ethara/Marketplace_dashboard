-- A dataset's files can now live in the private S3 bucket: ref is the folder
-- (key prefix) in the bucket, e.g. 'catalogue/CAD', and each file's ref is its
-- path inside it, the same path the Drive folder has.
ALTER TABLE dataset_sources DROP CONSTRAINT IF EXISTS dataset_sources_kind_check;
ALTER TABLE dataset_sources ADD CONSTRAINT dataset_sources_kind_check CHECK (kind IN ('local', 'drive', 's3'));
