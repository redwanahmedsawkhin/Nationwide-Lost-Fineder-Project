# LostFinder Bangladesh — Phase 1 Security Hardening & Reliability Upgrade Report

**Completion Date:** 2026-12-28  
**Project Root:** `lostfinder-bangladesh/`  
**Database Engine Verified:** AMPPS MySQL 8.0.46 (`lostfinder_db`, 34 tables, 73 foreign keys) + `node:sqlite` isolated test suite  
**Overall Phase 1 Result:** **ALL CONFIRMED HIGH, MEDIUM, AND P0 BACKUP ITEMS FIXED & VERIFIED**

---

## 1. Executive Summary Matrix

| ID | Issue / Requirement | Severity | Status | Verification Method |
|---|---|---|---|---|
| **SEC-01** | Open Redirect (`return_to`, `next`) | **High** | **FIXED & VERIFIED** | 13 malicious redirect payloads tested in unit + HTTP integration (`phase1-security-hardening.test.js`) + live browser QA (`?next=https://evil.example` → `/dashboard`) |
| **SEC-02** | Claim Submission IDOR (`lost_report_id` / `match_id`) | **High** | **FIXED & VERIFIED** | Automated regression tests for other-user report (`403`), forged match (`403`), mismatched IDs, nonexistent IDs (`404`), self-claim (`400`), & legitimate claim (`302`) + live browser QA |
| **BUG-03** | Found Report Update Validation & Mass Assignment | **Medium** | **FIXED & VERIFIED** | Automated tests (`400` invalid edit, `403` non-owner, mass-assignment blocked on `report_status`/`user_id`, valid edit `302`) + live browser QA (`POST /items/found/27/edit` returning `400` on invalid input & `302` on valid edit) |
| **BUG-04** | Orphaned Multer Upload Cleanup on CSRF / Validation Failure | **Medium** | **FIXED & VERIFIED** | Automated tests uploading valid PNG with invalid CSRF (`403`) & invalid form fields (`400`) proving 0 leftover files on disk while existing files stay intact |
| **BUG-05** | Duplicate Handover Prevention & Concurrency Safety | **Medium** | **FIXED & VERIFIED** | Migration `005` unique `active_claim_lock` constraint + transactional check; 5-way parallel `Promise.all` burst creates strictly 1 active handover without 500 errors + live browser QA |
| **BUG-06** | Missing Rate Limits (OTP, Reset Lockout, Reports, Claims, Socket.IO `chat:send`) | **Medium** | **FIXED & VERIFIED** | Automated tests for 5-try password-reset token lockout (`429` + invalidation), per-user `/profile/verify/request` limit (`429` without blocking unrelated users on same IP), and per-user Socket.IO `chat:send` throttle |
| **BUG-07** | Bounded Matching & Search Performance Optimization | **Medium** | **FIXED & VERIFIED** | Bounded ±180-day window + `LIMIT 200` same-district-prioritized candidates + batch existing-match preload + Case ID indexed lookup + batched `cover_image` query + Migration `005` composite indexes; verified in automated tests & live browser search |
| **P0-BACKUP** | Automated Encrypted MySQL Backup, Verify & Safe Restore | **High (P0)** | **FIXED & VERIFIED** | Live AMPPS MySQL backup (`199,311 B` SQL → `46,251 B` AES-256-GCM + gzip), SHA-256 + GCM verification, tamper-rejection test, retention pruning test, live-DB overwrite block test, and real restore into disposable `lostfinder_restore_test` with 100% parity (34 tables, 73 FKs, identical row counts) |

---

## 2. Detailed Issue-by-Issue Remediation

### 2.1 `SEC-01` — Open Redirect Vulnerability (**FIXED & VERIFIED**)
- **Root Cause:** `notificationController.markRead`, `chatController.postBlockUser`, and `chatController.postReportContent` redirected directly to unvalidated `req.body.return_to`, allowing `https://evil.example` and `//evil.example` redirects.
- **Files Changed:**
  - Created `src/utils/safeRedirect.js` (`sanitizeRedirectUrl`)
  - Updated `src/controllers/notificationController.js`
  - Updated `src/controllers/chatController.js`
  - Updated `src/controllers/authController.js`
  - Updated `src/middleware/auth.js`
- **Exact Remediation:** Built a single centralized redirect validator that enforces single-leading-slash relative paths, iteratively decodes percent-encoding (up to 3 passes), rejects backslashes (`\`, `%5c`), CRLF/control chars, protocol-relative URLs (`//`), dangerous schemes (`javascript:`, `data:`, `https:`), authority smuggling (`/@`), and optional `/auth/` redirect loops, normalizing via `new URL(..., 'http://local.invalid')` and falling back to safe local defaults.

### 2.2 `SEC-02` — Claim Submission IDOR (**FIXED & VERIFIED**)
- **Root Cause:** `claimController.createClaim` inserted client-supplied `lost_report_id` and updated `matches.status = 'claimed'` for client-supplied `match_id` without verifying ownership or relationship to `foundId`.
- **Files Changed:** `src/controllers/claimController.js`
- **Exact Remediation:** Added strict server-side validation before creating a claim:
  - Validates `foundId` is active (`not draft/closed/recovered/rejected`) and not owned by `req.user.id`.
  - Verifies optional `lost_report_id` exists, is not deleted/closed/recovered, and has `user_id === req.user.id` (blocks with `403` + logs `claim.idor_blocked` audit event otherwise).
  - Verifies optional `match_id` exists, matches `found_report_id === foundId`, belongs to `req.user.id`'s lost report, and agrees with `lost_report_id` if both are supplied.
  - Executes claim creation, verification answers, private evidence insertion, report status update, and match status update atomically inside `db.transaction(...)`.

### 2.3 `BUG-03` — Found Report Update Validation (**FIXED & VERIFIED**)
- **Root Cause:** `reportRoutes.js` applied `foundValidation` middleware to `POST /found/:id/edit`, but `foundController.updateFoundReport` never invoked `validationResult(req)`.
- **Files Changed:** `src/controllers/foundController.js`
- **Exact Remediation:** Added numeric ID validation, ownership check (`owner` or `admin`), full `validationResult(req)` error rendering (`400`), and strict allowlisted field extraction preventing mass assignment of `user_id`, `report_status`, `case_id`, or `is_demo`.

### 2.4 `BUG-04` — Orphaned Multer Uploads (**FIXED & VERIFIED**)
- **Root Cause:** Multer disk storage writes uploaded files prior to `verifyCsrf` and controller validation; rejected multipart requests left unreferenced files on disk.
- **Files Changed:** `src/middleware/upload.js`, `src/middleware/csrf.js`, `src/middleware/errorHandler.js`, `src/controllers/lostController.js`, `src/controllers/foundController.js`, `src/controllers/claimController.js`
- **Exact Remediation:** Added `cleanupUploadedFiles(req)` in `upload.js` restricted strictly to newly uploaded files in `req.files`/`req.file` inside `publicDir`/`privateDir` (never deleting existing saved user files), invoked automatically in `verifyCsrf` on failure, `globalErrorHandler`, and all validation/authorization/duplicate-guard early returns.

### 2.5 `BUG-05` — Duplicate Handover Prevention & Concurrency (**FIXED & VERIFIED**)
- **Root Cause:** `chatController.postCreateHandover` inserted new rows into `handover_records` without checking existing active handovers or enforcing uniqueness at the DB level.
- **Files Changed:** `database/migrations/005_phase1_security_reliability.sql`, `database/schema.sql`, `src/controllers/chatController.js`
- **Exact Remediation:** Added `active_claim_lock INT NULL` with `UNIQUE INDEX uq_handover_active_claim` (holds `claim_id` while active/completed, `NULL` if cancelled — compatible with both MySQL 8 and SQLite 3), wrapped `postCreateHandover` inside `db.transaction(...)`, and handled concurrent unique-constraint races gracefully with a clean redirect.

### 2.6 `BUG-06` — Rate Limits & OTP Lockout (**FIXED & VERIFIED**)
- **Root Cause:** `/profile/verify/*`, `POST /auth/reset-password`, report/claim creation, and Socket.IO `chat:send` lacked dedicated limits and per-token OTP failure lockouts.
- **Files Changed:** `src/middleware/rateLimit.js`, `src/routes/index.js`, `src/routes/authRoutes.js`, `src/routes/reportRoutes.js`, `src/routes/matchClaimRoutes.js`, `src/controllers/authController.js`, `src/server.js`, `database/migrations/005_phase1_security_reliability.sql`
- **Exact Remediation:** Added user-keyed (`user:<id>`) limiters (`otpVerifyLimiter`, `reportCreateLimiter`, `claimCreateLimiter`, `aiLimiter`) so shared NAT IPs do not cross-block unrelated users; added `resetPasswordLimiter`; added `password_resets.failed_attempts` with 5-attempt automatic token invalidation (never logging OTPs); added memory-bounded per-user `socketChatLimiter` (20 msgs/min) on `chat:send`.

### 2.7 `BUG-07` — Matching & Search Performance (**FIXED & VERIFIED**)
- **Root Cause:** `evaluateMatchesForReport` scanned all active reports in a category and ran per-candidate `SELECT` queries; `searchReports` ran per-row correlated `cover_image` subqueries and wrapped indexed columns in `LOWER(...)`.
- **Files Changed:** `src/services/matchingService.js`, `src/controllers/apiController.js`, `database/migrations/005_phase1_security_reliability.sql`
- **Exact Remediation:** Bounded matching candidates to ±180 days & `LIMIT 200` prioritized by same district/division + recency, preloaded all existing matches in one batch `Map`, added composite DB indexes, optimized MySQL case-insensitive search and indexed `LF-BD-...` Case ID lookups, and replaced correlated `cover_image` subqueries with a single paginated `IN (...)` batch query.

### 2.8 `P0-BACKUP` — Automated MySQL Backup, Verify & Safe Restore (**FIXED & VERIFIED**)
- **Files Created / Updated:**
  - `scripts/db/mysqlTools.js`
  - `scripts/db/backup-mysql.js`
  - `scripts/db/verify-backup.js`
  - `scripts/db/restore-mysql.js`
  - `docs/DATABASE_BACKUP_AND_RESTORE.md`
  - `.gitignore` (excludes `backups/`, `*.sql.gz`, `*.sql.gz.enc`)
  - `package.json` (`db:backup`, `db:backup:weekly`, `db:backup:verify`, `db:restore`)
- **Live AMPPS MySQL Execution Results:**
  - `npm run db:backup` → **SUCCESS** (`backups/daily/lostfinder_db_daily_20261227_190743Z.sql.gz.enc`, SQL `199,311 B` → encrypted gzip `46,251 B`, `MYSQL_PWD` used with zero exposed secrets).
  - `npm run db:backup:verify` → **PASS** (`34` tables verified, all 3 SHA-256 checksums + AES-256-GCM auth tag verified).
  - Safety guards → **PASS** (refused restore without `--confirm-restore=YES`; refused live `lostfinder_db` overwrite without `--allow-live-overwrite=I_UNDERSTAND`).
  - Disposable restore into `lostfinder_restore_test` → **PASS** (`34` tables, `73` foreign keys, 100% row parity: `users: 15, roles: 6, categories: 16, divisions: 8, districts: 64, lost_reports: 22, found_reports: 24, claims: 1, audit_logs: 70`), followed by clean drop of `lostfinder_restore_test`.

---

## 3. Database Migration Applied

- **`database/migrations/005_phase1_security_reliability.sql`** applied cleanly to live AMPPS MySQL `lostfinder_db` and verified on `node:sqlite`:
  - `handover_records.active_claim_lock` + backfill + `UNIQUE INDEX uq_handover_active_claim`
  - `password_resets.failed_attempts`
  - Performance indexes: `idx_lost_status_date`, `idx_found_status_date`, `idx_items_cat_brand`, `idx_items_name`

---

## 4. Test & Live QA Verification Results

- **Full Automated Test Suite (`npm test`)**: **49 / 49 passed, 0 failed, 0 skipped** (4.68 s), including 8 new comprehensive regression test blocks in `tests/integration/phase1-security-hardening.test.js` covering both SQLite and live AMPPS MySQL test files.
- **Live Browser QA (`http://localhost:3000` on AMPPS MySQL)**: **ALL CHECKS PASSED, 0 console errors** using 3 disposable QA accounts (`p1qa.owner@example.com`, `p1qa.finder@example.com`, `p1qa.admin@example.com`):
  - Open redirect (`?next=https://evil.example`) safely landed on `/dashboard`.
  - Lost (`LF-BD-2026-000051`) + Found (`LF-BD-2026-000052`) → Case ID search → Automatic **83%** match → Found Report edit server-side `400` validation & `302` valid save → Claim (`CLM-2026-7CNM406330`) with private details hidden → Approval → Secure Chat & Notifications → Dual-Party Handover (`HND-2026-93NN581768`) → Recovery (`REC-2026-AHDO636320`).
  - RBAC (`403` for non-admin on `/admin/users`) + Admin User Management (`200`) + Green SMTP Diagnostics (`YES` / `SUCCESS`).
  - All disposable QA records were purged after QA, restoring `lostfinder_db` cleanly to its exact baseline (`users: 15, lost: 22, found: 24, claims: 1`).

---

## 5. Remaining Limitations & Manual Deployment Steps

1. **Schedule automated backups on the host OS**: Register the Windows Task Scheduler or Linux cron jobs documented in `docs/DATABASE_BACKUP_AND_RESTORE.md`, and optionally sync `backups/` to encrypted offsite object storage (Backblaze B2 / AWS S3 / Cloudflare R2).
2. **Rotate the Gmail App Password** in Google Account (**Security → App Passwords**) and update `SMTP_PASS` in `.env` (since it was previously shared in chat).
3. **Production deployment items (Phase 2+)**:
   - Configure optional `BACKUP_ENCRYPTION_KEY` (dedicated 64-hex-char key separate from `DATA_ENCRYPTION_KEY`) in production `.env`.
   - Deploy behind an HTTPS reverse proxy (Nginx/Caddy/Cloudflare) with `NODE_ENV=production` and `APP_URL=https://...`.
   - Run `npm run demo:cleanup -- --execute` before public launch to clear demo seed records.
   - Multi-instance horizontal scaling will require Redis (`rate-limit-redis`, `@socket.io/redis-adapter`) and S3/R2 object storage (planned for Phase 2).
