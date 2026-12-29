-- LostFinder Bangladesh — Migration 004: Admin User Management, Roles, Suspension, Safe Deletion & Audit Metadata
-- Safe, non-destructive migration preserving all existing user accounts, admin accounts, reports, claims, and audit logs.
-- Compatible with AMPPS MySQL 8.0+ and SQLite test fallback.

ALTER TABLE users ADD COLUMN suspended_at DATETIME NULL AFTER account_status;
ALTER TABLE users ADD COLUMN suspended_by INT NULL AFTER suspended_at;
ALTER TABLE users ADD COLUMN suspension_reason VARCHAR(500) NULL AFTER suspended_by;
ALTER TABLE users ADD COLUMN suspension_expires_at DATETIME NULL AFTER suspension_reason;
ALTER TABLE users ADD COLUMN deleted_by INT NULL AFTER deleted_at;
ALTER TABLE users ADD COLUMN deletion_reason VARCHAR(500) NULL AFTER deleted_by;
ALTER TABLE users ADD COLUMN is_anonymized TINYINT(1) NOT NULL DEFAULT 0 AFTER deletion_reason;

ALTER TABLE audit_logs ADD COLUMN reason VARCHAR(500) NULL AFTER details_json;
ALTER TABLE audit_logs ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'success' AFTER reason;

CREATE INDEX idx_users_account_status ON users (account_status);
CREATE INDEX idx_users_created_at ON users (created_at);
CREATE INDEX idx_users_last_login_at ON users (last_login_at);
CREATE INDEX idx_users_deleted_at ON users (deleted_at);
CREATE INDEX idx_audit_entity ON audit_logs (entity_type, entity_id);

-- Add Super Admin and Moderator roles without disturbing existing role IDs
INSERT IGNORE INTO roles (name, display_name, description)
VALUES ('super_admin', 'Super Admin', 'Full system administrator with administrator role and platform security control');

INSERT IGNORE INTO roles (name, display_name, description)
VALUES ('moderator', 'Moderator', 'Community moderator able to review reports, claims, and moderate regular accounts');

-- Promote the original administrator account (id=1) to Super Admin if no Super Admin exists yet
UPDATE users
SET role_id = (SELECT id FROM roles WHERE name = 'super_admin' LIMIT 1)
WHERE id = 1
  AND role_id = (SELECT id FROM roles WHERE name = 'admin' LIMIT 1)
  AND NOT EXISTS (
    SELECT 1 FROM (
      SELECT u2.id FROM users u2
      JOIN roles r2 ON u2.role_id = r2.id
      WHERE r2.name = 'super_admin' AND u2.deleted_at IS NULL
    ) AS existing_super_admins
  );
