-- Client-facing OTS data catalogue.
--
-- Buyers (prospects such as Meta) sign in with their own email and see only
-- the catalogue: datasets grouped by category, each with a handful of sample
-- files that Ethara stores itself (never vendor links). Everything they open
-- is recorded in audit_events so the team can see buyer interest.
-- The catalogue is deliberately decoupled from `leads`: a dataset may point at
-- its source lead for internal reference, but buyers never see lead data.

-- ---------------------------------------------------------------------------
-- Buyer role
-- ---------------------------------------------------------------------------
ALTER TABLE roles DROP CONSTRAINT IF EXISTS roles_key_check;
ALTER TABLE roles ADD CONSTRAINT roles_key_check CHECK (key IN ('admin', 'leadership', 'team_member', 'buyer'));

INSERT INTO roles (key, label, description) VALUES
  ('buyer', 'Buyer', 'External prospect: the OTS data catalogue and its samples only')
ON CONFLICT (key) DO NOTHING;

INSERT INTO role_permissions (role, permission) VALUES
  ('buyer', 'catalog.view'),
  ('admin', 'catalog.view'),
  ('admin', 'catalog.manage'),
  ('admin', 'catalog.insights'),
  ('leadership', 'catalog.view'),
  ('leadership', 'catalog.insights'),
  ('team_member', 'catalog.view'),
  ('team_member', 'catalog.insights')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS datasets (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title          TEXT NOT NULL,
  category       TEXT NOT NULL,
  summary        TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  modality       TEXT,
  formats        TEXT[] NOT NULL DEFAULT '{}',
  volume         TEXT,                         -- as claimed, verbatim
  languages      TEXT,
  regions        TEXT,
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  allow_download BOOLEAN NOT NULL DEFAULT false, -- samples are view-only
  position       INTEGER NOT NULL DEFAULT 0,
  lead_id        TEXT,                         -- internal reference only; never shown to buyers
  internal_note  TEXT,                         -- internal only
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS datasets_status_idx ON datasets(status, category, position);

-- Sample files live in Ethara's own storage (SAMPLE_STORAGE_DIR), keyed by sha256.
CREATE TABLE IF NOT EXISTS dataset_samples (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id   UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  file_name    TEXT NOT NULL,
  mime_type    TEXT NOT NULL,
  size_bytes   BIGINT NOT NULL,
  sha256       TEXT NOT NULL,
  storage_key  TEXT NOT NULL,
  position     INTEGER NOT NULL DEFAULT 0,
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dataset_samples_dataset_idx ON dataset_samples(dataset_id, position);

-- ---------------------------------------------------------------------------
-- Buyer access
-- ---------------------------------------------------------------------------
-- Who may sign in as a buyer: an exact email or a whole domain (e.g. meta.com).
-- With the `buyer_open_signup` setting on, any verified email may sign in.
CREATE TABLE IF NOT EXISTS buyer_access (
  id          BIGSERIAL PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('email', 'domain')),
  value       TEXT NOT NULL,                  -- lower-cased
  organisation TEXT,                          -- label for the insights page, e.g. "Meta"
  note        TEXT,
  added_by    TEXT NOT NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, value)
);

-- Someone not on the list who tried to sign in with Google.
CREATE TABLE IF NOT EXISTS buyer_access_requests (
  id           BIGSERIAL PRIMARY KEY,
  email        TEXT NOT NULL,
  name         TEXT,
  organisation TEXT,
  message      TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  ip           TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by   TEXT,
  decided_at   TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS buyer_access_requests_pending_idx ON buyer_access_requests(email) WHERE status = 'pending';


-- ---------------------------------------------------------------------------
-- Enquiries ("Request full dataset")
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS enquiries (
  id          BIGSERIAL PRIMARY KEY,
  dataset_id  UUID REFERENCES datasets(id) ON DELETE SET NULL,
  user_id     UUID REFERENCES users(id),
  email       TEXT NOT NULL,
  interest    TEXT NOT NULL CHECK (interest IN ('full_dataset', 'pricing', 'custom', 'other')),
  message     TEXT,
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  handled_by  TEXT,
  handled_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS enquiries_time_idx ON enquiries(created_at DESC);

-- Buyer-interest queries filter audit_events by resource type.
CREATE INDEX IF NOT EXISTS audit_events_resource_idx ON audit_events(resource_type, occurred_at DESC);
