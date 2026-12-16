-- Every file of a dataset, not only the showcase samples. The files stay
-- where they are (a Google Drive folder, or a folder on the server); this is
-- an index of them, rebuilt by `npm run catalogue:index`. Indexing a source is
-- the approval step: nothing appears until staff index it.

CREATE TABLE IF NOT EXISTS dataset_sources (
  dataset_id   UUID PRIMARY KEY REFERENCES datasets(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('local', 'drive')),
  ref          TEXT NOT NULL,           -- absolute folder path, or Drive folder ID
  file_count   INTEGER NOT NULL DEFAULT 0,
  total_bytes  BIGINT NOT NULL DEFAULT 0,
  indexed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  indexed_by   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_files (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id   UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  folder       TEXT NOT NULL DEFAULT '', -- parent folders inside the source, '/'-joined; '' is the top
  name         TEXT NOT NULL,
  size_bytes   BIGINT NOT NULL,
  mime_type    TEXT NOT NULL,
  ref          TEXT NOT NULL,            -- path relative to the source folder, or Drive file ID
  modified_at  TIMESTAMPTZ,
  UNIQUE (dataset_id, ref)
);
CREATE INDEX IF NOT EXISTS dataset_files_folder_idx ON dataset_files(dataset_id, folder, name);
