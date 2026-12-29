-- LostFinder Bangladesh — Migration 007: Direct Claim & Quick Found Item Workflow
-- Safe, additive, non-destructive migration preserving all existing claims, handovers, recoveries, and notifications.
-- Extends the existing `claims`, `handover_records`, `recovery_records`, and `notifications` tables
-- without creating a duplicate or parallel claim system.

-- 1. Allow Direct Claims linked directly to a Lost Report (found_report_id nullable)
ALTER TABLE claims MODIFY COLUMN found_report_id INT DEFAULT NULL;

-- 2. Expand claim_status to support full lifecycle (PENDING, UNDER_REVIEW, MORE_INFO_REQUIRED, ACCEPTED/APPROVED, REJECTED, CANCELLED, COMPLETED, DISPUTED)
ALTER TABLE claims MODIFY COLUMN claim_status ENUM(
  'not_submitted',
  'pending',
  'under_review',
  'more_info_required',
  'approved',
  'accepted',
  'rejected',
  'cancelled',
  'completed',
  'disputed'
) NOT NULL DEFAULT 'pending';

-- 3. Add claim_type & direct claim fields to `claims`
ALTER TABLE claims ADD COLUMN claim_type ENUM('FOUND_REPORT_CLAIM','FOUND_BY_CLAIMANT','OWNER_CLAIM') NOT NULL DEFAULT 'FOUND_REPORT_CLAIM' AFTER claim_code;
ALTER TABLE claims ADD COLUMN has_item_physically TINYINT(1) DEFAULT NULL AFTER claimant_id;
ALTER TABLE claims ADD COLUMN found_location_text VARCHAR(255) DEFAULT NULL AFTER has_item_physically;
ALTER TABLE claims ADD COLUMN found_date DATE DEFAULT NULL AFTER found_location_text;
ALTER TABLE claims ADD COLUMN private_identifying_feature_encrypted TEXT DEFAULT NULL AFTER ownership_statement;
ALTER TABLE claims ADD COLUMN claimant_message TEXT DEFAULT NULL AFTER private_identifying_feature_encrypted;
ALTER TABLE claims ADD COLUMN internal_notes_encrypted TEXT DEFAULT NULL AFTER reviewer_notes;
ALTER TABLE claims ADD COLUMN rejection_reason VARCHAR(500) DEFAULT NULL AFTER internal_notes_encrypted;
ALTER TABLE claims ADD COLUMN more_info_request_note VARCHAR(500) DEFAULT NULL AFTER rejection_reason;
ALTER TABLE claims ADD COLUMN more_info_response TEXT DEFAULT NULL AFTER more_info_request_note;

CREATE INDEX idx_claims_lost ON claims (lost_report_id);
CREATE INDEX idx_claims_type_status ON claims (claim_type, claim_status);

-- 4. Complete Claim Status History table (immutable audit timeline per claim)
CREATE TABLE IF NOT EXISTS claim_status_history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  claim_id INT NOT NULL,
  from_status VARCHAR(40) DEFAULT NULL,
  to_status VARCHAR(40) NOT NULL,
  changed_by INT NOT NULL,
  note VARCHAR(500) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_csh_claim FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
  CONSTRAINT fk_csh_user FOREIGN KEY (changed_by) REFERENCES users(id),
  INDEX idx_csh_claim_created (claim_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Allow Handover & Recovery Records for Direct Lost-Report Claims (found_report_id nullable)
ALTER TABLE handover_records MODIFY COLUMN found_report_id INT DEFAULT NULL;
ALTER TABLE recovery_records MODIFY COLUMN found_report_id INT DEFAULT NULL;

-- 6. Expand Notification types for More Info Required, Under Review, and Cancelled claims
ALTER TABLE notifications MODIFY COLUMN type ENUM(
  'possible_match',
  'new_claim',
  'claim_approved',
  'claim_rejected',
  'claim_more_info',
  'claim_cancelled',
  'claim_under_review',
  'new_message',
  'report_approved',
  'report_rejected',
  'handover_requested',
  'handover_confirmed',
  'case_closed',
  'system'
) NOT NULL;
