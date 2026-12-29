-- Migration 009: Saved Watchlist, Notification Preferences, Contribution System, Report Timeline, Expiry/Archiving & Image Metadata
-- Compatible with MySQL 8.x (AMPPS) and SQLite 3 test fallback.

CREATE TABLE IF NOT EXISTS saved_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  report_type VARCHAR(10) NOT NULL,
  report_id INT NOT NULL,
  notify_on_match TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_saved_item (user_id, report_type, report_id),
  INDEX idx_saved_user_created (user_id, created_at),
  INDEX idx_saved_report (report_type, report_id),
  CONSTRAINT fk_saved_items_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id INT PRIMARY KEY,
  potential_matches TINYINT(1) NOT NULL DEFAULT 1,
  strong_matches TINYINT(1) NOT NULL DEFAULT 1,
  claim_updates TINYINT(1) NOT NULL DEFAULT 1,
  messages TINYINT(1) NOT NULL DEFAULT 1,
  recovery_updates TINYINT(1) NOT NULL DEFAULT 1,
  system_announcements TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_notif_prefs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contribution_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  event_key VARCHAR(140) NOT NULL UNIQUE,
  event_type VARCHAR(50) NOT NULL,
  points INT NOT NULL DEFAULT 0,
  entity_type VARCHAR(50) NULL,
  entity_id INT NULL,
  description VARCHAR(255) NOT NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_contrib_user_created (user_id, created_at),
  CONSTRAINT fk_contrib_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_badges (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  badge_code VARCHAR(64) NOT NULL,
  badge_label VARCHAR(120) NOT NULL,
  reason VARCHAR(255) NOT NULL,
  awarded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_badge (user_id, badge_code),
  CONSTRAINT fk_user_badges_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS report_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  report_type VARCHAR(10) NOT NULL,
  report_id INT NOT NULL,
  event_type VARCHAR(60) NOT NULL,
  title VARCHAR(180) NOT NULL,
  description TEXT NULL,
  actor_id INT NULL,
  visibility VARCHAR(20) NOT NULL DEFAULT 'public',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_report_events_lookup (report_type, report_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE lost_reports ADD COLUMN expires_at TIMESTAMP NULL;
ALTER TABLE lost_reports ADD COLUMN archived_at TIMESTAMP NULL;
ALTER TABLE lost_reports ADD COLUMN expiry_notified_at TIMESTAMP NULL;

ALTER TABLE found_reports ADD COLUMN expires_at TIMESTAMP NULL;
ALTER TABLE found_reports ADD COLUMN archived_at TIMESTAMP NULL;
ALTER TABLE found_reports ADD COLUMN expiry_notified_at TIMESTAMP NULL;

ALTER TABLE item_images ADD COLUMN thumbnail_filename VARCHAR(255) NULL;
ALTER TABLE item_images ADD COLUMN image_width INT NULL;
ALTER TABLE item_images ADD COLUMN image_height INT NULL;

INSERT IGNORE INTO platform_settings (setting_key, setting_value, description)
VALUES
  ('report_expiry_days', '90', 'Number of days before inactive Lost/Found reports are eligible for archiving'),
  ('report_expiry_warning_days', '7', 'Days before expiry to notify report owners'),
  ('backup_retention_daily_days', '14', 'Retention days for encrypted daily backups');
