-- Envelope encryption: each version's object is encrypted with its own random data key (DEK); the DEK is stored only WRAPPED by the
-- master key (KEK) held outside the database. Destroying the wrapped key (crypto-shredding) makes any copy of the ciphertext unreadable.
ALTER TABLE document_versions ADD COLUMN wrapped_key bytea, ADD COLUMN key_version text;

-- One-time, purpose-bound tickets for authorised file downloads straight from the API (bytes never pass through Vercel).
CREATE TABLE file_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version_id uuid NOT NULL,
  origin text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- TOTP two-factor authentication. The secret is stored encrypted under the master key; recovery codes only as hashes.
CREATE TABLE user_totp (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc bytea NOT NULL,
  confirmed_at timestamptz,
  last_step bigint,                      -- replay protection: a code is accepted once
  recovery_hashes bytea[] NOT NULL DEFAULT '{}'
);

ALTER TABLE users ADD COLUMN password_changed_at timestamptz;
ALTER TABLE workspaces ADD COLUMN deleted_at timestamptz;

GRANT SELECT, INSERT, UPDATE, DELETE ON file_tickets, user_totp TO vl_app;
GRANT UPDATE ON workspaces TO vl_app;
GRANT DELETE ON users TO vl_app;
