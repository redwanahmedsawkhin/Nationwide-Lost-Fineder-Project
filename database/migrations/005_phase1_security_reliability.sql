-- LostFinder Bangladesh — Migration 005: Phase 1 Security Hardening & Reliability
-- Safe, non-destructive migration preserving all existing user accounts, reports, claims, handovers, and audit logs.
-- Compatible with AMPPS MySQL 8.0+ and SQLite test fallback.

-- 1. Database-level duplicate active handover prevention (BUG-05)
-- active_claim_lock holds claim_id while handover is active/completed, and NULL when cancelled.
-- UNIQUE allows multiple NULLs (cancelled) while strictly permitting at most one active/completed handover per claim.
ALTER TABLE handover_records ADD COLUMN active_claim_lock INT NULL AFTER claim_id;
UPDATE handover_records SET active_claim_lock = claim_id WHERE status <> 'cancelled' AND active_claim_lock IS NULL;
CREATE UNIQUE INDEX uq_handover_active_claim ON handover_records (active_claim_lock);

-- 2. Per-token failed OTP attempt counter for password resets & verification OTPs (BUG-06)
ALTER TABLE password_resets ADD COLUMN failed_attempts INT NOT NULL DEFAULT 0 AFTER expires_at;

-- 3. Composite & search performance indexes for bounded matching and search filtering (BUG-07)
CREATE INDEX idx_lost_status_date ON lost_reports (deleted_at, report_status, lost_date);
CREATE INDEX idx_found_status_date ON found_reports (deleted_at, report_status, found_date);
CREATE INDEX idx_items_cat_brand ON items (category_id, brand);
CREATE INDEX idx_items_name ON items (item_name);
