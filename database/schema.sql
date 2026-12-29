-- ============================================================================
-- LostFinder Bangladesh — Complete Normalized MySQL 8.x Relational Schema
-- Engine: InnoDB | Charset: utf8mb4 | Collation: utf8mb4_unicode_ci
-- ============================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  version VARCHAR(100) NOT NULL UNIQUE,
  applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 1. Roles
CREATE TABLE IF NOT EXISTS roles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  display_name VARCHAR(100) NOT NULL,
  description VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Users (User Verification Status separated from Report & Claim Status)
CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  role_id INT NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  phone VARCHAR(30) DEFAULT NULL,
  password_hash VARCHAR(255) NOT NULL,
  user_verification_status ENUM('unverified','phone_verified','email_verified','identity_verified') NOT NULL DEFAULT 'unverified',
  is_email_verified TINYINT(1) NOT NULL DEFAULT 0,
  email_verified_at DATETIME DEFAULT NULL,
  email_verification_token_hash VARCHAR(128) DEFAULT NULL,
  email_verification_expires_at DATETIME DEFAULT NULL,
  email_verification_sent_at DATETIME DEFAULT NULL,
  verification_attempts INT NOT NULL DEFAULT 0,
  is_phone_verified TINYINT(1) NOT NULL DEFAULT 0,
  is_identity_verified TINYINT(1) NOT NULL DEFAULT 0,
  account_status ENUM('active','suspended','deactivated') NOT NULL DEFAULT 'active',
  suspended_at DATETIME DEFAULT NULL,
  suspended_by INT DEFAULT NULL,
  suspension_reason VARCHAR(500) DEFAULT NULL,
  suspension_expires_at DATETIME DEFAULT NULL,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  last_login_at DATETIME DEFAULT NULL,
  deleted_at DATETIME DEFAULT NULL,
  deleted_by INT DEFAULT NULL,
  deletion_reason VARCHAR(500) DEFAULT NULL,
  is_anonymized TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(id),
  INDEX idx_users_role (role_id),
  INDEX idx_users_status (account_status),
  INDEX idx_users_account_status (account_status),
  INDEX idx_users_created_at (created_at),
  INDEX idx_users_last_login_at (last_login_at),
  INDEX idx_users_deleted_at (deleted_at),
  INDEX idx_users_demo (is_demo),
  INDEX idx_users_email_verify_token (email_verification_token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Geography Hierarchy: Division -> District -> Upazila -> Local Area
CREATE TABLE IF NOT EXISTS divisions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  name_bn VARCHAR(120) DEFAULT NULL,
  latitude DECIMAL(10,7) DEFAULT NULL,
  longitude DECIMAL(10,7) DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS districts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  division_id INT NOT NULL,
  name VARCHAR(100) NOT NULL,
  name_bn VARCHAR(120) DEFAULT NULL,
  latitude DECIMAL(10,7) DEFAULT NULL,
  longitude DECIMAL(10,7) DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_district_division_name (division_id, name),
  CONSTRAINT fk_districts_division FOREIGN KEY (division_id) REFERENCES divisions(id) ON DELETE CASCADE,
  INDEX idx_districts_division (division_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS upazilas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  district_id INT NOT NULL,
  name VARCHAR(120) NOT NULL,
  name_bn VARCHAR(140) DEFAULT NULL,
  latitude DECIMAL(10,7) DEFAULT NULL,
  longitude DECIMAL(10,7) DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_upazila_district_name (district_id, name),
  CONSTRAINT fk_upazilas_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE,
  INDEX idx_upazilas_district (district_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS local_areas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  upazila_id INT NOT NULL,
  name VARCHAR(150) NOT NULL,
  name_bn VARCHAR(160) DEFAULT NULL,
  latitude DECIMAL(10,7) DEFAULT NULL,
  longitude DECIMAL(10,7) DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_local_area_upazila_name (upazila_id, name),
  CONSTRAINT fk_local_areas_upazila FOREIGN KEY (upazila_id) REFERENCES upazilas(id) ON DELETE CASCADE,
  INDEX idx_local_areas_upazila (upazila_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. User Profiles
CREATE TABLE IF NOT EXISTS user_profiles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL UNIQUE,
  bio TEXT DEFAULT NULL,
  preferred_language ENUM('en','bn') NOT NULL DEFAULT 'en',
  division_id INT DEFAULT NULL,
  district_id INT DEFAULT NULL,
  upazila_id INT DEFAULT NULL,
  recovery_count INT NOT NULL DEFAULT 0,
  trust_score INT NOT NULL DEFAULT 50,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_profiles_division FOREIGN KEY (division_id) REFERENCES divisions(id) ON DELETE SET NULL,
  CONSTRAINT fk_profiles_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE SET NULL,
  CONSTRAINT fk_profiles_upazila FOREIGN KEY (upazila_id) REFERENCES upazilas(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Password Resets & Dev OTP Verification
CREATE TABLE IF NOT EXISTS password_resets (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  purpose ENUM('password_reset','phone_otp','email_verify') NOT NULL DEFAULT 'password_reset',
  token_hash VARCHAR(255) NOT NULL,
  expires_at DATETIME NOT NULL,
  failed_attempts INT NOT NULL DEFAULT 0,
  used_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_resets_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_resets_user_purpose (user_id, purpose)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. User Blocks
CREATE TABLE IF NOT EXISTS user_blocks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  blocker_id INT NOT NULL,
  blocked_id INT NOT NULL,
  reason VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_block (blocker_id, blocked_id),
  CONSTRAINT fk_blocks_blocker FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_blocks_blocked FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Item Categories
CREATE TABLE IF NOT EXISTS categories (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  name_bn VARCHAR(120) DEFAULT NULL,
  slug VARCHAR(100) NOT NULL UNIQUE,
  icon VARCHAR(60) NOT NULL DEFAULT 'bi-box-seam',
  description VARCHAR(255) DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Case ID Sequences (LF-BD-YYYY-XXXXXX)
CREATE TABLE IF NOT EXISTS case_sequences (
  seq_year INT PRIMARY KEY,
  last_number INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Normalized Items Table
CREATE TABLE IF NOT EXISTS items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  category_id INT NOT NULL,
  item_name VARCHAR(180) NOT NULL,
  brand VARCHAR(100) DEFAULT NULL,
  model VARCHAR(120) DEFAULT NULL,
  color VARCHAR(60) DEFAULT NULL,
  description TEXT NOT NULL,
  unique_characteristics TEXT DEFAULT NULL,
  serial_number_encrypted TEXT DEFAULT NULL,
  imei_encrypted TEXT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_items_category FOREIGN KEY (category_id) REFERENCES categories(id),
  INDEX idx_items_category (category_id),
  INDEX idx_items_brand (brand),
  INDEX idx_items_color (color),
  INDEX idx_items_name (item_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Lost Reports
CREATE TABLE IF NOT EXISTS lost_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  case_id VARCHAR(32) NOT NULL UNIQUE,
  user_id INT NOT NULL,
  item_id INT NOT NULL,
  division_id INT NOT NULL,
  district_id INT NOT NULL,
  upazila_id INT DEFAULT NULL,
  local_area_id INT DEFAULT NULL,
  approximate_location VARCHAR(255) NOT NULL,
  latitude DECIMAL(10,7) DEFAULT NULL,
  longitude DECIMAL(10,7) DEFAULT NULL,
  lost_date DATE NOT NULL,
  lost_time VARCHAR(20) DEFAULT NULL,
  optional_identifying_info_encrypted TEXT DEFAULT NULL,
  report_status ENUM('draft','pending_review','published','matched','under_verification','recovered','closed','rejected') NOT NULL DEFAULT 'published',
  moderation_notes TEXT DEFAULT NULL,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  deleted_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_lost_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_lost_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  CONSTRAINT fk_lost_division FOREIGN KEY (division_id) REFERENCES divisions(id),
  CONSTRAINT fk_lost_district FOREIGN KEY (district_id) REFERENCES districts(id),
  CONSTRAINT fk_lost_upazila FOREIGN KEY (upazila_id) REFERENCES upazilas(id) ON DELETE SET NULL,
  CONSTRAINT fk_lost_local_area FOREIGN KEY (local_area_id) REFERENCES local_areas(id) ON DELETE SET NULL,
  INDEX idx_lost_status (report_status),
  INDEX idx_lost_location (division_id, district_id, upazila_id),
  INDEX idx_lost_date (lost_date),
  INDEX idx_lost_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Found Reports
CREATE TABLE IF NOT EXISTS found_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  case_id VARCHAR(32) NOT NULL UNIQUE,
  user_id INT NOT NULL,
  item_id INT NOT NULL,
  division_id INT NOT NULL,
  district_id INT NOT NULL,
  upazila_id INT DEFAULT NULL,
  local_area_id INT DEFAULT NULL,
  approximate_location VARCHAR(255) NOT NULL,
  latitude DECIMAL(10,7) DEFAULT NULL,
  longitude DECIMAL(10,7) DEFAULT NULL,
  found_date DATE NOT NULL,
  found_time VARCHAR(20) DEFAULT NULL,
  report_status ENUM('draft','pending_review','published','matched','under_verification','recovered','closed','rejected') NOT NULL DEFAULT 'published',
  moderation_notes TEXT DEFAULT NULL,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  deleted_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_found_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_found_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  CONSTRAINT fk_found_division FOREIGN KEY (division_id) REFERENCES divisions(id),
  CONSTRAINT fk_found_district FOREIGN KEY (district_id) REFERENCES districts(id),
  CONSTRAINT fk_found_upazila FOREIGN KEY (upazila_id) REFERENCES upazilas(id) ON DELETE SET NULL,
  CONSTRAINT fk_found_local_area FOREIGN KEY (local_area_id) REFERENCES local_areas(id) ON DELETE SET NULL,
  INDEX idx_found_status (report_status),
  INDEX idx_found_location (division_id, district_id, upazila_id),
  INDEX idx_found_date (found_date),
  INDEX idx_found_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Item Images (Public vs Private access-controlled storage)
CREATE TABLE IF NOT EXISTS item_images (
  id INT AUTO_INCREMENT PRIMARY KEY,
  item_id INT NOT NULL,
  report_type ENUM('lost','found') NOT NULL,
  report_id INT NOT NULL,
  filename VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  file_size INT NOT NULL,
  storage_zone ENUM('public','private') NOT NULL DEFAULT 'public',
  is_sensitive TINYINT(1) NOT NULL DEFAULT 0,
  uploaded_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_images_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  CONSTRAINT fk_images_user FOREIGN KEY (uploaded_by) REFERENCES users(id),
  INDEX idx_images_report (report_type, report_id),
  INDEX idx_images_zone (storage_zone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. Private Item Details (Encrypted, NEVER publicly serialized)
CREATE TABLE IF NOT EXISTS private_item_details (
  id INT AUTO_INCREMENT PRIMARY KEY,
  found_report_id INT NOT NULL UNIQUE,
  hidden_characteristics_encrypted TEXT DEFAULT NULL,
  private_markings_encrypted TEXT DEFAULT NULL,
  serial_or_imei_encrypted TEXT DEFAULT NULL,
  internal_details_encrypted TEXT DEFAULT NULL,
  verification_notes_encrypted TEXT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_private_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. Matches (AI-Assisted Weighted Scoring)
CREATE TABLE IF NOT EXISTS matches (
  id INT AUTO_INCREMENT PRIMARY KEY,
  lost_report_id INT NOT NULL,
  found_report_id INT NOT NULL,
  match_score DECIMAL(5,2) NOT NULL,
  semantic_score DECIMAL(5,2) DEFAULT NULL,
  attribute_scores_json TEXT NOT NULL,
  matched_attributes_json TEXT NOT NULL,
  missing_attributes_json TEXT NOT NULL,
  conflicting_attributes_json TEXT NOT NULL,
  status ENUM('suggested','viewed','claimed','dismissed') NOT NULL DEFAULT 'suggested',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_match_pair (lost_report_id, found_report_id),
  CONSTRAINT fk_matches_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_matches_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id) ON DELETE CASCADE,
  INDEX idx_matches_score (match_score),
  INDEX idx_matches_lost (lost_report_id),
  INDEX idx_matches_found (found_report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. Verification Questions (Private finder questions for claimants)
CREATE TABLE IF NOT EXISTS verification_questions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  found_report_id INT NOT NULL,
  question_text VARCHAR(500) NOT NULL,
  expected_answer_encrypted TEXT NOT NULL,
  created_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_vq_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_vq_user FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX idx_vq_found (found_report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. Ownership Claims (Ownership Verification Status separated)
CREATE TABLE IF NOT EXISTS claims (
  id INT AUTO_INCREMENT PRIMARY KEY,
  claim_code VARCHAR(36) NOT NULL UNIQUE,
  found_report_id INT NOT NULL,
  lost_report_id INT DEFAULT NULL,
  match_id INT DEFAULT NULL,
  claimant_id INT NOT NULL,
  claim_status ENUM('not_submitted','pending','under_review','approved','rejected','disputed') NOT NULL DEFAULT 'pending',
  ownership_statement TEXT NOT NULL,
  additional_details_encrypted TEXT DEFAULT NULL,
  serial_or_imei_submitted_encrypted TEXT DEFAULT NULL,
  reviewer_id INT DEFAULT NULL,
  reviewer_notes TEXT DEFAULT NULL,
  reviewed_at DATETIME DEFAULT NULL,
  is_disputed TINYINT(1) NOT NULL DEFAULT 0,
  dispute_reason TEXT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_claims_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id) ON DELETE CASCADE,
  CONSTRAINT fk_claims_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_claims_match FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE SET NULL,
  CONSTRAINT fk_claims_claimant FOREIGN KEY (claimant_id) REFERENCES users(id),
  CONSTRAINT fk_claims_reviewer FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_claims_found (found_report_id),
  INDEX idx_claims_claimant (claimant_id),
  INDEX idx_claims_status (claim_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 17. Verification Answers
CREATE TABLE IF NOT EXISTS verification_answers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  claim_id INT NOT NULL,
  question_id INT NOT NULL,
  answer_encrypted TEXT NOT NULL,
  similarity_hint DECIMAL(5,2) DEFAULT NULL,
  reviewer_assessment ENUM('unreviewed','matches','partial','mismatch') NOT NULL DEFAULT 'unreviewed',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_claim_question (claim_id, question_id),
  CONSTRAINT fk_va_claim FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
  CONSTRAINT fk_va_question FOREIGN KEY (question_id) REFERENCES verification_questions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 18. Ownership Evidence (Stored exclusively in private storage)
CREATE TABLE IF NOT EXISTS ownership_evidence (
  id INT AUTO_INCREMENT PRIMARY KEY,
  claim_id INT NOT NULL,
  evidence_type ENUM('receipt','photo','serial_proof','id_match','other') NOT NULL DEFAULT 'photo',
  description VARCHAR(500) DEFAULT NULL,
  filename VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  file_size INT NOT NULL,
  uploaded_by INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_evidence_claim FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
  CONSTRAINT fk_evidence_user FOREIGN KEY (uploaded_by) REFERENCES users(id),
  INDEX idx_evidence_claim (claim_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 19. Secure Conversations
CREATE TABLE IF NOT EXISTS conversations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  found_report_id INT DEFAULT NULL,
  lost_report_id INT DEFAULT NULL,
  claim_id INT DEFAULT NULL,
  participant_one_id INT NOT NULL,
  participant_two_id INT NOT NULL,
  status ENUM('active','closed','blocked') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_conv_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_conv_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_conv_claim FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE SET NULL,
  CONSTRAINT fk_conv_p1 FOREIGN KEY (participant_one_id) REFERENCES users(id),
  CONSTRAINT fk_conv_p2 FOREIGN KEY (participant_two_id) REFERENCES users(id),
  INDEX idx_conv_participants (participant_one_id, participant_two_id),
  INDEX idx_conv_claim (claim_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 20. Messages
CREATE TABLE IF NOT EXISTS messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  conversation_id INT NOT NULL,
  sender_id INT NOT NULL,
  body TEXT NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  read_at DATETIME DEFAULT NULL,
  is_flagged TINYINT(1) NOT NULL DEFAULT 0,
  flag_reason VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_msg_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  CONSTRAINT fk_msg_sender FOREIGN KEY (sender_id) REFERENCES users(id),
  INDEX idx_msg_conv_created (conversation_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 21. Notifications
CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  type ENUM('possible_match','new_claim','claim_approved','claim_rejected','new_message','report_approved','report_rejected','handover_requested','handover_confirmed','case_closed','system') NOT NULL,
  title VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  link_url VARCHAR(255) DEFAULT NULL,
  metadata_json TEXT DEFAULT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  read_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_notif_user_read (user_id, is_read),
  INDEX idx_notif_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 22. Handover Records
CREATE TABLE IF NOT EXISTS handover_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  handover_ref VARCHAR(40) NOT NULL UNIQUE,
  claim_id INT NOT NULL,
  active_claim_lock INT DEFAULT NULL,
  found_report_id INT NOT NULL,
  lost_report_id INT DEFAULT NULL,
  owner_id INT NOT NULL,
  finder_id INT NOT NULL,
  meeting_location_encrypted TEXT NOT NULL,
  meeting_time DATETIME NOT NULL,
  notes_encrypted TEXT DEFAULT NULL,
  owner_confirmed_at DATETIME DEFAULT NULL,
  finder_confirmed_at DATETIME DEFAULT NULL,
  status ENUM('requested','scheduled','partially_confirmed','completed','cancelled') NOT NULL DEFAULT 'requested',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_handover_claim FOREIGN KEY (claim_id) REFERENCES claims(id),
  CONSTRAINT fk_handover_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id),
  CONSTRAINT fk_handover_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_handover_owner FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT fk_handover_finder FOREIGN KEY (finder_id) REFERENCES users(id),
  INDEX idx_handover_claim (claim_id),
  UNIQUE KEY uq_handover_active_claim (active_claim_lock),
  INDEX idx_handover_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 23. Recovery Records
CREATE TABLE IF NOT EXISTS recovery_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  recovery_code VARCHAR(40) NOT NULL UNIQUE,
  handover_id INT NOT NULL,
  claim_id INT NOT NULL,
  lost_report_id INT DEFAULT NULL,
  found_report_id INT NOT NULL,
  owner_id INT NOT NULL,
  finder_id INT NOT NULL,
  category_id INT NOT NULL,
  district_id INT NOT NULL,
  recovery_story TEXT DEFAULT NULL,
  share_public_story TINYINT(1) NOT NULL DEFAULT 0,
  is_demo TINYINT(1) NOT NULL DEFAULT 0,
  recovered_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rec_handover FOREIGN KEY (handover_id) REFERENCES handover_records(id),
  CONSTRAINT fk_rec_claim FOREIGN KEY (claim_id) REFERENCES claims(id),
  CONSTRAINT fk_rec_lost FOREIGN KEY (lost_report_id) REFERENCES lost_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_rec_found FOREIGN KEY (found_report_id) REFERENCES found_reports(id),
  CONSTRAINT fk_rec_owner FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT fk_rec_finder FOREIGN KEY (finder_id) REFERENCES users(id),
  CONSTRAINT fk_rec_cat FOREIGN KEY (category_id) REFERENCES categories(id),
  CONSTRAINT fk_rec_dist FOREIGN KEY (district_id) REFERENCES districts(id),
  INDEX idx_rec_public (share_public_story, is_demo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 24. User Reports (Suspicious accounts, posts, or messages)
CREATE TABLE IF NOT EXISTS user_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  reporter_id INT NOT NULL,
  reported_user_id INT DEFAULT NULL,
  target_type ENUM('user','lost_report','found_report','message','claim') NOT NULL,
  target_id INT NOT NULL,
  reason VARCHAR(120) NOT NULL,
  details TEXT DEFAULT NULL,
  status ENUM('open','under_review','resolved','dismissed') NOT NULL DEFAULT 'open',
  reviewed_by INT DEFAULT NULL,
  resolution_notes TEXT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_urep_reporter FOREIGN KEY (reporter_id) REFERENCES users(id),
  CONSTRAINT fk_urep_reported FOREIGN KEY (reported_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_urep_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_urep_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 25. Fraud Flags (Human-in-the-loop only — never auto-ban)
CREATE TABLE IF NOT EXISTS fraud_flags (
  id INT AUTO_INCREMENT PRIMARY KEY,
  entity_type ENUM('user','lost_report','found_report','claim','message') NOT NULL,
  entity_id INT NOT NULL,
  user_id INT DEFAULT NULL,
  flag_type VARCHAR(80) NOT NULL,
  severity ENUM('low','medium','high') NOT NULL DEFAULT 'medium',
  details TEXT NOT NULL,
  ai_generated TINYINT(1) NOT NULL DEFAULT 0,
  status ENUM('open','reviewed_safe','confirmed_abuse','appealed') NOT NULL DEFAULT 'open',
  reviewed_by INT DEFAULT NULL,
  review_notes TEXT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ff_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_ff_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_ff_status (status),
  INDEX idx_ff_entity (entity_type, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 26. Verified Organizations (Future-Ready Foundation)
CREATE TABLE IF NOT EXISTS organizations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(180) NOT NULL,
  org_type ENUM('university','police_station','hospital','railway_station','bus_operator','business','other') NOT NULL,
  registration_number VARCHAR(120) DEFAULT NULL,
  division_id INT DEFAULT NULL,
  district_id INT DEFAULT NULL,
  contact_email VARCHAR(160) NOT NULL,
  contact_phone VARCHAR(30) DEFAULT NULL,
  evidence_notes TEXT DEFAULT NULL,
  verification_status ENUM('pending','verified','rejected','suspended') NOT NULL DEFAULT 'pending',
  verified_by INT DEFAULT NULL,
  verified_at DATETIME DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_org_div FOREIGN KEY (division_id) REFERENCES divisions(id) ON DELETE SET NULL,
  CONSTRAINT fk_org_dist FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE SET NULL,
  CONSTRAINT fk_org_verifier FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_org_status (verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 27. Organization Members
CREATE TABLE IF NOT EXISTS organization_members (
  id INT AUTO_INCREMENT PRIMARY KEY,
  organization_id INT NOT NULL,
  user_id INT NOT NULL,
  member_role ENUM('admin','staff','reviewer') NOT NULL DEFAULT 'staff',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_org_member (organization_id, user_id),
  CONSTRAINT fk_om_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
  CONSTRAINT fk_om_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 28. Platform Settings
CREATE TABLE IF NOT EXISTS platform_settings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  setting_key VARCHAR(100) NOT NULL UNIQUE,
  setting_value TEXT NOT NULL,
  description VARCHAR(255) DEFAULT NULL,
  updated_by INT DEFAULT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_settings_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 29. Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  actor_id INT DEFAULT NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id INT DEFAULT NULL,
  ip_address VARCHAR(64) DEFAULT NULL,
  user_agent VARCHAR(255) DEFAULT NULL,
  details_json TEXT DEFAULT NULL,
  reason VARCHAR(500) DEFAULT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'success',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_audit_action (action),
  INDEX idx_audit_entity (entity_type, entity_id),
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 30. Persistent Session Store
CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) PRIMARY KEY,
  expires BIGINT UNSIGNED NOT NULL,
  data MEDIUMTEXT,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
