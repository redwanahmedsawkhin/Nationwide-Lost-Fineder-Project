-- LostFinder Bangladesh — Migration 007 (SQLite companion): Direct Claim & Quick Found Item Workflow
-- Safely rebuilds tables where SQLite requires relaxed NOT NULL / expanded CHECK constraints, preserving all existing data.

PRAGMA foreign_keys = OFF;

-- 1. Rebuild `claims` with nullable found_report_id, claim_type, expanded claim_status, and direct-claim fields
CREATE TABLE claims_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_code VARCHAR(36) NOT NULL UNIQUE,
  claim_type TEXT NOT NULL DEFAULT 'FOUND_REPORT_CLAIM' CHECK(claim_type IN ('FOUND_REPORT_CLAIM','FOUND_BY_CLAIMANT','OWNER_CLAIM')),
  found_report_id INT DEFAULT NULL,
  lost_report_id INT DEFAULT NULL,
  match_id INT DEFAULT NULL,
  claimant_id INT NOT NULL,
  has_item_physically INTEGER DEFAULT NULL,
  found_location_text VARCHAR(255) DEFAULT NULL,
  found_date DATE DEFAULT NULL,
  claim_status TEXT NOT NULL DEFAULT 'pending' CHECK(claim_status IN ('not_submitted','pending','under_review','more_info_required','approved','accepted','rejected','cancelled','completed','disputed')),
  ownership_statement TEXT NOT NULL,
  private_identifying_feature_encrypted TEXT DEFAULT NULL,
  claimant_message TEXT DEFAULT NULL,
  additional_details_encrypted TEXT DEFAULT NULL,
  serial_or_imei_submitted_encrypted TEXT DEFAULT NULL,
  reviewer_id INT DEFAULT NULL,
  reviewer_notes TEXT DEFAULT NULL,
  internal_notes_encrypted TEXT DEFAULT NULL,
  rejection_reason VARCHAR(500) DEFAULT NULL,
  more_info_request_note VARCHAR(500) DEFAULT NULL,
  more_info_response TEXT DEFAULT NULL,
  reviewed_at DATETIME DEFAULT NULL,
  is_disputed INTEGER NOT NULL DEFAULT 0,
  dispute_reason TEXT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_claims_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_claims_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_claims_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE SET NULL,
  CONSTRAINT fk_claims_claimant FOREIGN KEY (claimant_id) REFERENCES users(id),
  CONSTRAINT fk_claims_reviewer FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO claims_new (
  id, claim_code, found_report_id, lost_report_id, match_id, claimant_id,
  claim_status, ownership_statement, additional_details_encrypted, serial_or_imei_submitted_encrypted,
  reviewer_id, reviewer_notes, reviewed_at, is_disputed, dispute_reason, created_at, updated_at
)
SELECT
  id, claim_code, found_report_id, lost_report_id, match_id, claimant_id,
  claim_status, ownership_statement, additional_details_encrypted, serial_or_imei_submitted_encrypted,
  reviewer_id, reviewer_notes, reviewed_at, is_disputed, dispute_reason, created_at, updated_at
FROM claims;

DROP TABLE claims;
ALTER TABLE claims_new RENAME TO claims;

CREATE INDEX IF NOT EXISTS idx_claims_found ON claims (found_report_id);
CREATE INDEX IF NOT EXISTS idx_claims_lost ON claims (lost_report_id);
CREATE INDEX IF NOT EXISTS idx_claims_claimant ON claims (claimant_id);
CREATE INDEX IF NOT EXISTS idx_claims_status ON claims (claim_status);
CREATE INDEX IF NOT EXISTS idx_claims_type_status ON claims (claim_type, claim_status);

-- 2. Claim Status History table
CREATE TABLE IF NOT EXISTS claim_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INT NOT NULL,
  from_status VARCHAR(40) DEFAULT NULL,
  to_status VARCHAR(40) NOT NULL,
  changed_by INT NOT NULL,
  note VARCHAR(500) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_csh_claim FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
  CONSTRAINT fk_csh_user FOREIGN KEY (changed_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_csh_claim_created ON claim_status_history (claim_id, created_at);

-- 3. Rebuild `handover_records` with nullable found_report_id (preserving active_claim_lock UNIQUE constraint)
CREATE TABLE handover_records_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  handover_ref VARCHAR(40) NOT NULL UNIQUE,
  claim_id INT NOT NULL,
  active_claim_lock INT NULL,
  found_report_id INT DEFAULT NULL,
  lost_report_id INT DEFAULT NULL,
  owner_id INT NOT NULL,
  finder_id INT NOT NULL,
  meeting_location_encrypted TEXT NOT NULL,
  meeting_time DATETIME NOT NULL,
  notes_encrypted TEXT DEFAULT NULL,
  owner_confirmed_at DATETIME DEFAULT NULL,
  finder_confirmed_at DATETIME DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','scheduled','partially_confirmed','completed','cancelled')),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_handover_claim FOREIGN KEY (claim_id) REFERENCES claims(id),
  CONSTRAINT fk_handover_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id),
  CONSTRAINT fk_handover_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_handover_owner FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT fk_handover_finder FOREIGN KEY (finder_id) REFERENCES users(id)
);

INSERT INTO handover_records_new (
  id, handover_ref, claim_id, active_claim_lock, found_report_id, lost_report_id,
  owner_id, finder_id, meeting_location_encrypted, meeting_time, notes_encrypted,
  owner_confirmed_at, finder_confirmed_at, status, created_at, updated_at
)
SELECT
  id, handover_ref, claim_id, active_claim_lock, found_report_id, lost_report_id,
  owner_id, finder_id, meeting_location_encrypted, meeting_time, notes_encrypted,
  owner_confirmed_at, finder_confirmed_at, status, created_at, updated_at
FROM handover_records;

DROP TABLE handover_records;
ALTER TABLE handover_records_new RENAME TO handover_records;

CREATE UNIQUE INDEX IF NOT EXISTS uq_handover_active_claim ON handover_records (active_claim_lock);
CREATE INDEX IF NOT EXISTS idx_handover_claim ON handover_records (claim_id);
CREATE INDEX IF NOT EXISTS idx_handover_status ON handover_records (status);

-- 4. Rebuild `recovery_records` with nullable found_report_id
CREATE TABLE recovery_records_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recovery_code VARCHAR(40) NOT NULL UNIQUE,
  handover_id INT NOT NULL,
  claim_id INT NOT NULL,
  lost_report_id INT DEFAULT NULL,
  found_report_id INT DEFAULT NULL,
  owner_id INT NOT NULL,
  finder_id INT NOT NULL,
  category_id INT NOT NULL,
  district_id INT NOT NULL,
  recovery_story TEXT DEFAULT NULL,
  share_public_story INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  recovered_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rec_handover FOREIGN KEY (handover_id) REFERENCES handover_records(id),
  CONSTRAINT fk_rec_claim FOREIGN KEY (claim_id) REFERENCES claims(id),
  CONSTRAINT fk_rec_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_rec_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id),
  CONSTRAINT fk_rec_owner FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT fk_rec_finder FOREIGN KEY (finder_id) REFERENCES users(id),
  CONSTRAINT fk_rec_cat FOREIGN KEY (category_id) REFERENCES categories(id),
  CONSTRAINT fk_rec_dist FOREIGN KEY (district_id) REFERENCES districts(id)
);

INSERT INTO recovery_records_new (
  id, recovery_code, handover_id, claim_id, lost_report_id, found_report_id,
  owner_id, finder_id, category_id, district_id, recovery_story, share_public_story, is_demo, recovered_at
)
SELECT
  id, recovery_code, handover_id, claim_id, lost_report_id, found_report_id,
  owner_id, finder_id, category_id, district_id, recovery_story, share_public_story, is_demo, recovered_at
FROM recovery_records;

DROP TABLE recovery_records;
ALTER TABLE recovery_records_new RENAME TO recovery_records;

CREATE INDEX IF NOT EXISTS idx_rec_public ON recovery_records (share_public_story, is_demo);

-- 5. Rebuild `notifications` with expanded type CHECK constraint
CREATE TABLE notifications_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('possible_match','new_claim','claim_approved','claim_rejected','claim_more_info','claim_cancelled','claim_under_review','new_message','report_approved','report_rejected','handover_requested','handover_confirmed','case_closed','system')),
  title VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  link_url VARCHAR(255) DEFAULT NULL,
  metadata_json TEXT DEFAULT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  read_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO notifications_new (id, user_id, type, title, message, link_url, metadata_json, is_read, read_at, created_at)
SELECT id, user_id, type, title, message, link_url, metadata_json, is_read, read_at, created_at
FROM notifications;

DROP TABLE notifications;
ALTER TABLE notifications_new RENAME TO notifications;

CREATE INDEX IF NOT EXISTS idx_notif_user_read ON notifications (user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notif_created ON notifications (created_at);

PRAGMA foreign_keys = ON;
