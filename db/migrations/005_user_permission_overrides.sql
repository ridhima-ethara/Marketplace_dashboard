-- Per-user module grants (granted = true) and revocations (granted = false),
-- applied on top of the role's defaults. Managed from the Admin Console.
CREATE TABLE IF NOT EXISTS user_permission_overrides (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  granted    BOOLEAN NOT NULL,
  changed_by TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission)
);
