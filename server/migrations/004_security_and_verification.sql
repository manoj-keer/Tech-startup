-- Security and email verification schema.
-- Existing Google identities were verified by Google at link time.
-- Password-based accounts remain unverified until they complete the new flow.

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMP WITH TIME ZONE;

UPDATE users
SET email_verified_at = COALESCE(email_verified_at, created_at)
WHERE google_id IS NOT NULL AND email_verified_at IS NULL;

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  used_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_verification_user_id
  ON email_verification_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_email_verification_expires_at
  ON email_verification_tokens(expires_at);

-- Existing password accounts must prove email ownership before receiving a session.
UPDATE user_sessions
SET revoked = true
WHERE user_id IN (
  SELECT id FROM users WHERE email_verified_at IS NULL AND google_id IS NULL
);

-- Public project intake uses a separate single-use claim token. The token hash,
-- never the raw token, is stored on the project row.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS claim_token_hash VARCHAR(128);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS claim_expires_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS claim_used_at TIMESTAMP WITH TIME ZONE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_claim_token_hash
  ON projects(claim_token_hash) WHERE claim_token_hash IS NOT NULL;
