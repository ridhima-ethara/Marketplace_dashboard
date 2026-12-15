-- Ethara Data Sourcing Dashboard — core schema
-- Source records are imported verbatim from the pipeline CSV / Google Sheet.
-- Dropped records are kept in `leads` (never deleted or modified) and are
-- excluded from every active query through the `active_leads` view.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Source provenance
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS source_imports (
  id            BIGSERIAL PRIMARY KEY,
  source_kind   TEXT NOT NULL CHECK (source_kind IN ('csv', 'google_sheet')),
  source_ref    TEXT NOT NULL,                 -- file path or spreadsheet id/gid
  source_sha256 TEXT NOT NULL,
  record_count  INTEGER NOT NULL,
  dropped_count INTEGER NOT NULL,
  active_count  INTEGER NOT NULL,
  validation    JSONB NOT NULL,                -- full validation report
  imported_by   TEXT NOT NULL,                 -- user email or 'cli'
  imported_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per Lead ID. Values are stored exactly as they appear in the source.
CREATE TABLE IF NOT EXISTS leads (
  id                TEXT PRIMARY KEY,           -- e.g. L-001 (unique Lead ID)
  company           TEXT NOT NULL,              -- "Lead / company"
  domain            TEXT,
  stage             TEXT,
  samples_link      TEXT,                       -- label(s) as written in the sheet
  sample_qc_report  TEXT,
  next_step         TEXT,
  seller_type       TEXT,
  data_offered      TEXT,
  total_volume      TEXT,                       -- claimed volume, verbatim
  samples           TEXT,                       -- 'Yes' / 'No' verbatim
  qc_status         TEXT,
  remarks           TEXT,
  risks_notes       TEXT,
  -- Volume distinctions. Only claimed volume exists in the source today;
  -- the others stay NULL (= "not recorded"), never 0.
  delivered_sample_volume TEXT,
  verified_volume         TEXT,
  -- Provenance
  present_in_source BOOLEAN NOT NULL DEFAULT true, -- false if the row vanished from the latest source
  source_row        INTEGER NOT NULL,           -- 1-based data row in the source
  source_import_id  BIGINT NOT NULL REFERENCES source_imports(id),
  raw_record        JSONB NOT NULL,             -- the untouched source row
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Single enforcement point for the Dropped exclusion. Application code reads
-- leads ONLY through this view (see src/lib/leads.ts).
CREATE OR REPLACE VIEW active_leads AS
  SELECT * FROM leads
  WHERE lower(btrim(coalesce(stage, ''))) <> 'dropped'
    AND present_in_source;

-- ---------------------------------------------------------------------------
-- Users, roles, permissions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  key         TEXT PRIMARY KEY CHECK (key IN ('admin', 'leadership', 'team_member')),
  label       TEXT NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role       TEXT NOT NULL REFERENCES roles(key),
  permission TEXT NOT NULL,
  PRIMARY KEY (role, permission)
);

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,           -- lower-cased, verified by IdP
  name          TEXT,
  picture_url   TEXT,
  idp           TEXT,                           -- 'google'
  idp_subject   TEXT UNIQUE,                    -- OIDC `sub`
  hosted_domain TEXT,                           -- OIDC `hd`
  role          TEXT NOT NULL DEFAULT 'team_member' REFERENCES roles(key),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  provisioned_by TEXT NOT NULL,                 -- 'bootstrap' | 'domain' | admin email
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

-- Company scoping for team members (leadership/admin see all via permission).
CREATE TABLE IF NOT EXISTS user_company_access (
  user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lead_id  TEXT NOT NULL REFERENCES leads(id),
  granted_by TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lead_id)
);

-- Encrypted Google tokens (AES-256-GCM, key from TOKEN_ENCRYPTION_KEY).
-- Never returned to the browser.
CREATE TABLE IF NOT EXISTS oauth_tokens (
  user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  scopes         TEXT NOT NULL,
  access_token_enc  TEXT NOT NULL,
  refresh_token_enc TEXT,
  expires_at     TIMESTAMPTZ NOT NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Sessions & login activity
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash      TEXT NOT NULL UNIQUE,          -- sha256 of cookie token
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idp             TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_active_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL,          -- absolute expiry
  ended_at        TIMESTAMPTZ,
  end_reason      TEXT CHECK (end_reason IN ('logout', 'expired', 'idle_timeout', 'revoked')),
  ip              TEXT,
  user_agent      TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_open_idx ON sessions(ended_at) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS login_events (
  id          BIGSERIAL PRIMARY KEY,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  event       TEXT NOT NULL CHECK (event IN ('login', 'logout', 'session_expired', 'session_revoked')),
  result      TEXT NOT NULL CHECK (result IN ('success', 'failure')),
  reason      TEXT,                              -- failure reason / expiry kind
  email       TEXT,                              -- as asserted by the IdP (verified when result=success)
  user_id     UUID REFERENCES users(id),
  idp         TEXT,
  idp_subject TEXT,
  session_id  UUID REFERENCES sessions(id),
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS login_events_time_idx ON login_events(occurred_at DESC);

-- ---------------------------------------------------------------------------
-- Audit trail (append-only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_events (
  id            BIGSERIAL PRIMARY KEY,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now(),   -- UTC
  user_id       UUID REFERENCES users(id),
  user_email    TEXT,                                 -- verified email at time of event
  action        TEXT NOT NULL,
  lead_id       TEXT,
  resource_type TEXT,
  resource_id   TEXT,
  resource_name TEXT,
  result        TEXT NOT NULL CHECK (result IN ('success', 'failure', 'denied')),
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  session_id    UUID,
  ip            TEXT
);
CREATE INDEX IF NOT EXISTS audit_events_time_idx ON audit_events(occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_user_idx ON audit_events(user_email);
CREATE INDEX IF NOT EXISTS audit_events_action_idx ON audit_events(action);

-- Administrative changes are recorded separately with before/after state.
CREATE TABLE IF NOT EXISTS admin_audit_events (
  id           BIGSERIAL PRIMARY KEY,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id     UUID REFERENCES users(id),
  actor_email  TEXT NOT NULL,
  action       TEXT NOT NULL,
  target_type  TEXT NOT NULL,
  target_id    TEXT,
  before_state JSONB,
  after_state  JSONB,
  metadata     JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS admin_audit_time_idx ON admin_audit_events(occurred_at DESC);

-- Append-only guard. UPDATE is never allowed. DELETE is only allowed for the
-- retention job, which sets `ethara.retention_purge = on` inside its
-- transaction and may only remove rows older than the retention window.
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger AS $$
DECLARE
  retention_days INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'audit records are append-only (UPDATE blocked on %)', TG_TABLE_NAME;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF coalesce(current_setting('ethara.retention_purge', true), 'off') <> 'on' THEN
      RAISE EXCEPTION 'audit records are append-only (DELETE blocked on %)', TG_TABLE_NAME;
    END IF;
    retention_days := coalesce(nullif(current_setting('ethara.retention_days', true), '')::int, 365);
    IF OLD.occurred_at > now() - make_interval(days => retention_days) THEN
      RAISE EXCEPTION 'cannot purge audit record % inside the retention window', OLD.id;
    END IF;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_events_append_only ON audit_events;
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS admin_audit_append_only ON admin_audit_events;
CREATE TRIGGER admin_audit_append_only BEFORE UPDATE OR DELETE ON admin_audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
DROP TRIGGER IF EXISTS login_events_append_only ON login_events;
CREATE TRIGGER login_events_append_only BEFORE UPDATE OR DELETE ON login_events
  FOR EACH ROW EXECUTE FUNCTION audit_append_only();
-- TRUNCATE bypasses row triggers, so block it explicitly.
CREATE OR REPLACE FUNCTION audit_block_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit records are append-only (TRUNCATE blocked on %)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS audit_events_no_truncate ON audit_events;
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_block_truncate();
DROP TRIGGER IF EXISTS admin_audit_no_truncate ON admin_audit_events;
CREATE TRIGGER admin_audit_no_truncate BEFORE TRUNCATE ON admin_audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_block_truncate();
DROP TRIGGER IF EXISTS login_events_no_truncate ON login_events;
CREATE TRIGGER login_events_no_truncate BEFORE TRUNCATE ON login_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_block_truncate();

-- ---------------------------------------------------------------------------
-- Google Drive resource mapping & cache
-- ---------------------------------------------------------------------------
-- Each sample / QC-report reference in the sheet becomes one row. A row is
-- "resolved" only once a real Drive ID has been confirmed via the Drive API.
CREATE TABLE IF NOT EXISTS drive_mappings (
  id            BIGSERIAL PRIMARY KEY,
  lead_id       TEXT NOT NULL REFERENCES leads(id),
  kind          TEXT NOT NULL CHECK (kind IN ('sample', 'qc_report')),
  label         TEXT NOT NULL,                  -- the reference text from the sheet
  position      INTEGER NOT NULL DEFAULT 0,     -- order within the cell
  drive_id      TEXT,                           -- resolved Drive file/folder ID
  drive_mime    TEXT,
  drive_name    TEXT,
  status        TEXT NOT NULL DEFAULT 'unresolved'
                CHECK (status IN ('unresolved', 'resolved', 'not_a_link', 'inaccessible')),
  resolution_source TEXT CHECK (resolution_source IN ('sheet_hyperlink', 'manual')),
  source_url    TEXT,                           -- hyperlink as found in the sheet
  note          TEXT,
  resolved_by   TEXT,
  resolved_at   TIMESTAMPTZ,
  UNIQUE (lead_id, kind, label)
);

-- Every Drive item we have listed beneath a mapped root. The content proxy
-- only serves IDs present here, so the API cannot be used to reach arbitrary
-- Drive files.
CREATE TABLE IF NOT EXISTS drive_items (
  drive_id      TEXT NOT NULL,
  lead_id       TEXT NOT NULL REFERENCES leads(id),
  mapping_id    BIGINT NOT NULL REFERENCES drive_mappings(id) ON DELETE CASCADE,
  parent_id     TEXT,
  name          TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  size_bytes    BIGINT,
  modified_time TIMESTAMPTZ,
  md5           TEXT,
  is_folder     BOOLEAN NOT NULL,
  depth         INTEGER NOT NULL,               -- 1 = direct child of the mapped root
  crumbs        JSONB NOT NULL,                 -- [{id,name}] from mapped root to parent
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (drive_id, lead_id)
);
CREATE INDEX IF NOT EXISTS drive_items_parent_idx ON drive_items(parent_id);

CREATE TABLE IF NOT EXISTS drive_folder_cache (
  folder_id  TEXT PRIMARY KEY,
  listed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Integration configuration (non-secret values only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name       TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
