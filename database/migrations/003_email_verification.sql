-- ============================================================================
-- Migration 003: Mandatory Email Verification Columns & Indexes
-- Preserves all existing user records and foreign keys.
-- Only backfills email_verified_at for accounts ALREADY verified (is_email_verified = 1).
-- Never auto-verifies unverified legacy accounts.
-- ============================================================================

ALTER TABLE users
  ADD COLUMN email_verified_at DATETIME DEFAULT NULL AFTER is_email_verified;

ALTER TABLE users
  ADD COLUMN email_verification_token_hash VARCHAR(128) DEFAULT NULL AFTER email_verified_at;

ALTER TABLE users
  ADD COLUMN email_verification_expires_at DATETIME DEFAULT NULL AFTER email_verification_token_hash;

ALTER TABLE users
  ADD COLUMN email_verification_sent_at DATETIME DEFAULT NULL AFTER email_verification_expires_at;

ALTER TABLE users
  ADD COLUMN verification_attempts INT NOT NULL DEFAULT 0 AFTER email_verification_sent_at;

CREATE INDEX idx_users_email_verify_token ON users (email_verification_token_hash);

UPDATE users
SET email_verified_at = created_at
WHERE is_email_verified = 1 AND email_verified_at IS NULL;
