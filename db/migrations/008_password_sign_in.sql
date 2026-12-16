-- Email and password sign-in for buyers (staff keep Google sign-in).
-- Passwords are stored only as scrypt hashes.

-- The password of an approved buyer account.
CREATE TABLE IF NOT EXISTS user_passwords (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hash       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A sign-up waiting for approval on the Buyer Access page. The account is
-- created at the first sign-in after approval. Email ownership is not proven
-- (no codes or links by design), so approval is the check.
CREATE TABLE IF NOT EXISTS password_signups (
  email        TEXT PRIMARY KEY,
  name         TEXT,
  organisation TEXT,
  hash         TEXT NOT NULL,
  ip           TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
