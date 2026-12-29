-- LostFinder Bangladesh — Migration 008: Automatic Match Classification, Notification Deduplication & Exam Demo Metadata
-- Safe, additive, non-destructive migration compatible with AMPPS MySQL 8.0+ and SQLite 3 test fallback.
-- Preserves all existing users, reports, matches, claims, handovers, and audit logs.

-- 1. Extend `matches` with calibrated classification bands & notification deduplication state
ALTER TABLE matches ADD COLUMN match_classification VARCHAR(40) NOT NULL DEFAULT 'low_confidence' AFTER match_score;
ALTER TABLE matches ADD COLUMN notified_at DATETIME DEFAULT NULL AFTER status;
ALTER TABLE matches ADD COLUMN notified_score DECIMAL(5,2) DEFAULT NULL AFTER notified_at;
ALTER TABLE matches ADD COLUMN last_notified_hash VARCHAR(64) DEFAULT NULL AFTER notified_score;

CREATE INDEX idx_matches_classification ON matches (match_classification, match_score);

-- 2. Backfill existing match classifications accurately from existing scores
UPDATE matches
SET match_classification = CASE
  WHEN match_score >= 90 THEN 'strong_match'
  WHEN match_score >= 75 THEN 'possible_match'
  WHEN match_score >= 50 THEN 'low_confidence'
  ELSE 'below_threshold'
END;

-- 3. Seed configurable engineering match thresholds (never presented as calibrated probabilities)
INSERT IGNORE INTO platform_settings (setting_key, setting_value, description) VALUES
  ('match_threshold_strong', '90', 'Minimum score (0-100) for Strong Match classification'),
  ('match_threshold_possible', '75', 'Minimum score (0-100) for Possible Match classification'),
  ('match_threshold_low', '50', 'Minimum score (0-100) for Low-Confidence Suggestion and automatic match notification'),
  ('match_notify_min_score', '50', 'Minimum match score required before sending automatic in-app match notifications');
