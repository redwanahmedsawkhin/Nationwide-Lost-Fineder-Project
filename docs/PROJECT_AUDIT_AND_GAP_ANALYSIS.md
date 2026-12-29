# LostFinder Bangladesh — Complete Project Audit, Integration Gap Analysis & End-to-End QA Report

**Audit Date:** 2026-12-28  
**Project Root:** `lostfinder-bangladesh/`  
**Stack Audited:** Node.js v24 / Express 4.21 / EJS 3.1 / AMPPS MySQL 8.0.46 (`lostfinder_db`, 34 tables) + `node:sqlite` test fallback / Socket.IO 4.8 / Nodemailer 6.10 / Helmet 8 / Multer 2 / Bootstrap 5.3 / Leaflet 1.9 + OpenStreetMap / Chart.js 4.4  
**Scope:** Full source-code inspection, database schema & index audit, live AMPPS MySQL End-to-End browser QA, live Gmail SMTP verification, security testing, performance benchmarking, automated test audit, and integration gap analysis.

---

## 1. Executive Summary

LostFinder Bangladesh is a substantially built, genuinely functional full-stack civic web platform — not a prototype or CRUD mockup. All core end-to-end recovery workflows (Registration → Mandatory Single-Use Email Verification → Login → Lost & Found Reporting → Weighted Automatic Matching → Private Ownership Claims → Dual-Party Safe Handover → Recovery Record → Real-Time Secure Chat & Notifications → Admin User Management & RBAC → Live Gmail SMTP) were **executed and verified end-to-end** against live AMPPS MySQL 8.0 and an active browser session with **0 console errors** and **41 / 41 automated tests passing**.

However, this audit identified **real security, validation, operational, and scalability gaps** that should be resolved before public nationwide launch:

| Severity | Count | Summary of Confirmed Findings |
|---|---:|---|
| **Critical** | **0** | No critical unauthenticated RCE, SQL injection, auth bypass, or secret-exposure vulnerabilities were found. |
| **High** | **2** | (1) Unvalidated `return_to` Open Redirect (`CWE-601`) in 3 POST endpoints (`notificationController.js`, `chatController.js`); (2) Zero automated database backup/restore scripts or verified recovery runbook (`mysqldump` / retention). |
| **Medium** | **7** | (1) IDOR on `lost_report_id` & `match_id` during claim creation (`claimController.js`); (2) Missing `validationResult(req)` check in `foundController.updateFoundReport`; (3) Orphaned uploaded files left on disk when CSRF (`403`) or validation (`400`) rejects multipart requests; (4) Missing duplicate-handover guard (`chatController.postCreateHandover`); (5) Missing rate limiting on profile 6-digit OTP verification, claim creation, report creation, and Socket.IO `chat:send`; (6) Synchronous unbounded category-wide matching loop + leading-wildcard `LIKE '%...%'` search; (7) Local-only disk storage for uploads (no S3/Cloudinary) + in-memory rate-limit/Socket.IO state limiting horizontal scaling. |
| **Low** | **5** | (1) Incomplete Bangladesh Upazila dataset (132 of 495 official upazilas seeded; admin-extensible); (2) Admin moderation tables (`reports`, `claims`, `safety`) capped at `LIMIT 150–200` without server-side pagination; (3) No image compression/resizing/EXIF stripping on user uploads; (4) No external error monitoring (Sentry) or PWA manifest/service worker; (5) Minor UI polish (navbar collapse breakpoint at `1440px` / double native chevron on some `<select>` controls). |

**Overall Verdict:** **Strong Beta / Pre-Production Candidate** — core product workflows, privacy encryption, mandatory email verification, and admin controls are solid; resolving the **2 High** and **5 Core Medium** items (~2–3 focused engineering days) will bring the platform to genuine public launch readiness.

---

## 2. Existing Feature Inventory

Classification key:
1. **Fully Implemented** | 2. **Partially Implemented** | 3. **UI Only / Backend Missing** | 4. **Not Implemented** | 5. **Implemented but Not Tested** | 6. **Broken**

| # | Module / Feature | Classification | Key Source Files | Verification Evidence |
|---|---|---|---|---|
| 1 | Registration, Login, Logout | **1. Fully Implemented** | `src/routes/authRoutes.js`, `src/controllers/authController.js`, `src/config/session.js` | Verified via `workflows.test.js`, `mysql-auth-session.test.js` (restart persistence), & live browser QA |
| 2 | Mandatory Email Verification | **1. Fully Implemented** | `src/controllers/authController.js`, `src/middleware/auth.js`, `src/views/auth/{check-inbox,verify-email-result,resend-verification}.ejs`, `database/migrations/003_email_verification.sql` | 17-case `email-verification.test.js` + live Gmail SMTP registration & resend QA |
| 3 | Password Reset | **1. Fully Implemented** | `src/controllers/authController.js` (`postForgotPassword`, `postResetPassword`), `src/views/auth/forgot-password.ejs` | Verified via `fallbacks-security.test.js` & `security-and-audit.test.js` (wrong/reused/short-pw rejected) |
| 4 | User Profile | **2. Partially Implemented** | `src/controllers/authController.js` (`getProfilePage`, `postUpdateProfile`, OTP endpoints), `src/views/dashboard/profile.ejs` | Profile edit + simulated phone OTP tested; live Bangladesh SMS gateway credentials not configured; no avatar upload; missing OTP rate limit |
| 5 | Lost Reports | **1. Fully Implemented** | `src/routes/reportRoutes.js`, `src/controllers/lostController.js`, `src/views/reports/{lost-form,list,detail}.ejs` | Full create/edit/status/case-ID/privacy/cross-type guard tested in unit/integration + live browser E2E |
| 6 | Found Reports | **2. Partially Implemented** | `src/routes/reportRoutes.js`, `src/controllers/foundController.js`, `src/views/reports/found-form.ejs` | Create/private details/verification questions/detail/status verified; **Medium bug**: `updateFoundReport` skips `validationResult(req)` |
| 7 | Image Upload | **2. Partially Implemented** | `src/middleware/upload.js`, `src/controllers/{lost,found,claim}Controller.js` | Magic-byte spoofing rejection, size/MIME limits, and access-controlled private file streaming verified; **gaps**: orphaned files on CSRF/validation failure, no EXIF stripping or resizing |
| 8 | Search, Filters & Pagination | **1. Fully Implemented** | `src/controllers/apiController.js`, `src/views/reports/{list,search}.ejs`, `src/public/js/main.js` | Parameterized search, multi-filter, sort whitelist, pagination, & live suggestions verified; uses `LIKE '%...%'` (scalability gap at high volume) |
| 9 | AI-Assisted Matching | **1. Fully Implemented** | `src/services/matchingService.js`, `src/services/aiService.js`, `src/controllers/matchController.js` | Deterministic 9-attribute weighted engine (100% total) + Smart Report Assistant verified; OpenAI LLM & Vision image matching remain optional unconfigured hooks |
| 10 | Claim Submission | **2. Partially Implemented** | `src/controllers/claimController.js`, `src/views/claims/{new,index}.ejs` | Duplicate-claim prevention, multi-claimant dispute detection, private evidence uploads verified; **Medium security gap**: unverified `lost_report_id` / `match_id` ownership on submit |
| 11 | Ownership Verification | **1. Fully Implemented** | `src/controllers/claimController.js`, `src/views/claims/detail.ejs`, `src/services/privacyService.js` | Finder expected answers & private markings encrypted (AES-256-GCM) and strictly hidden from claimants & public; disputed claims require admin approval |
| 12 | Messaging & Socket.IO | **1. Fully Implemented** | `src/server.js`, `src/controllers/chatController.js`, `src/public/js/chat.js`, `src/views/chat/{index,room}.ejs` | Authenticated Socket.IO handshake + per-conversation auth + live chat + scam flagging + blocking verified; **gaps**: no socket event rate limit & unvalidated `return_to` on block/report |
| 13 | Notifications | **2. Partially Implemented** | `src/services/notificationService.js`, `src/controllers/notificationController.js`, `src/views/dashboard/notifications.ejs` | Persistent notifications + Socket.IO badge + read/read-all verified; **High bug**: unvalidated `return_to` open redirect in `markRead` |
| 14 | Handover & Recovery | **2. Partially Implemented** | `src/controllers/chatController.js` (`postCreateHandover`, `postConfirmHandover`), `src/views/claims/detail.ejs` | Encrypted meeting location, dual-party confirmation, `HND-`/`REC-` generation, and status transition verified live; **Medium bug**: missing duplicate-handover check |
| 15 | Admin Dashboard | **2. Partially Implemented** | `src/controllers/adminController.js`, `src/views/admin/{dashboard,reports,claims,categories,locations,safety,organizations,settings}.ejs` | Live KPIs, Chart.js analytics, moderation, categories, locations, orgs, settings verified; moderation lists capped at `LIMIT 150–200` without pagination |
| 16 | User Management | **1. Fully Implemented** | `src/controllers/adminUserController.js`, `src/views/admin/{users,user-detail}.ejs`, `src/public/js/admin-users.js` | 7 KPIs, server-side search/filter/sort/pagination, profile edit, suspend/reactivate + instant session/socket revocation, soft/permanent delete (with FK-aware anonymization), bulk actions, CSV export all verified |
| 17 | Role-Based Access Control | **1. Fully Implemented** | `src/middleware/auth.js`, `src/routes/adminRoutes.js`, `src/controllers/adminUserController.js` | `super_admin`, `admin`, `moderator`, `user`, `verified_org` enforced server-side; privilege escalation, self-deletion, and last/original Super Admin protections verified |
| 18 | Audit Logs | **1. Fully Implemented** | `src/services/auditService.js`, `database/migrations/004_admin_user_management.sql`, `src/views/admin/{settings,user-detail}.ejs` | Immutable DB-backed audit trail with actor, action, entity, IP, user-agent, JSON metadata, reason, and success/failure status; preserved on user deletion |
| 19 | Bangladesh Location Hierarchy | **2. Partially Implemented** | `database/seeds/bangladeshLocations.js`, `src/controllers/apiController.js`, `src/public/js/main.js` | All **8 divisions** and **64 districts** seeded with real coordinates + dependent dropdowns + admin add-upazila; **132 of 495** upazilas and 271 local areas currently seeded |
| 20 | Demo Data Isolation | **1. Fully Implemented** | `src/controllers/{home,api,lost,found}Controller.js`, `scripts/cleanupDemoData.js` | Zero visible sample labels on public UI; `is_demo = 1` excluded in `NODE_ENV=production` across homepage, listings, search, suggestions, and detail (`404`); dry-run cleanup CLI ready |
| 21 | SMTP Diagnostics | **1. Fully Implemented** | `src/config/smtp.js`, `src/services/mailService.js`, `src/views/admin/settings.ejs`, `tests/unit/smtp-config.test.js` | Centralized project-root `.env` loading, safe boolean diagnostics, sanitized error categories, live Gmail `smtp.gmail.com:587` connection & real email delivery verified |

---

## 3. Feature-by-Feature Audit

1. **Authentication (`src/controllers/authController.js`, `src/config/session.js`)**: Uses `bcryptjs` (cost 10 for users, 12 for admin), persistent MySQL `sessions` store (`DatabaseSessionStore`), session regeneration on login, `HttpOnly` + `SameSite=lax` cookies, `Secure` cookies in production, and relative-path-only `next` redirect sanitization. Dotted Gmail addresses are preserved verbatim via `.toLowerCase()` instead of `.normalizeEmail()`.
2. **Mandatory Email Verification (`src/controllers/authController.js`, `src/middleware/auth.js`)**: Generates 256-bit random hex tokens, stores only SHA-256 hashes, enforces 24-hour expiry via UTC-safe `parseUtcDateTime()`, enforces atomic single-use invalidation (`affectedRows === 1`), blocks unverified login (`403`), strips unverified sessions in `attachUserToLocals` and Socket.IO handshake, and enforces a 60s resend cooldown + 5 attempts/24h cap with non-enumerating responses.
3. **Password Reset (`src/controllers/authController.js:304–395`)**: 6-digit OTP hashed with SHA-256, 15-minute expiry, single-use `used_at` enforcement. *Gap:* `password_resets` has no per-token failed attempt counter (relies only on 30-req/15min IP `authLimiter`).
4. **User Profile (`src/controllers/authController.js:397–510`)**: Updates name, phone, language, bio, and Bangladesh location. Phone OTP uses `smsService.js` (honest local fallback when `SMS_API_URL` is unset). *Gap:* No profile photo upload workflow (UI falls back to clean initials avatar) and `/profile/verify/confirm` lacks a dedicated rate limiter.
5. **Lost & Found Reporting (`src/controllers/lostController.js`, `src/controllers/foundController.js`)**: Canonical `/items/lost/*` and `/items/found/*` plus legacy `/lost/*` and `/found/*` routes properly ordered before numeric `:id(\\d+)`. Cross-type form submission guard (`expected_report_type`) prevents misfiled reports. Unique transactional Case IDs (`LF-BD-YYYY-XXXXXX`) generated via `case_sequences`. Found reports encrypt all 5 private detail fields and verification question answers via AES-256-GCM (`privacyService.js`). *Defect:* `foundController.updateFoundReport` omits `validationResult(req)`.
6. **Image Upload (`src/middleware/upload.js`)**: Enforces MIME whitelist, 5 MB limit, 5-file cap, UUID filenames, path-traversal neutralization (`sanitizeFilenameForPath`), magic-byte content inspection (`JPEG`, `PNG`, `WebP`, `PDF`), and separate `storage/private/` directory outside `src/public/`. *Defect:* Files written by Multer prior to `verifyCsrf` or `validationResult(req)` are not unlinked on failure.
7. **Search, Filters & Pagination (`src/controllers/apiController.js`)**: Parameterized SQL across Lost/Found/All, category, brand, color, division/district/upazila, date range, keywords, whitelisted `ORDER BY`, and pagination. Search suggestions (`/api/v1/search/suggestions`) respect production demo exclusion. *Gap:* No Bangla transliteration/synonym search or MySQL `FULLTEXT` index.
8. **AI-Assisted Matching & Smart Report Assistant (`src/services/matchingService.js`, `src/services/aiService.js`)**: Deterministic 9-attribute scoring model (Category 15%, Name 10%, Brand 10%, Model 10%, Color 5% with Bangla color synonyms, Description 15%, Location 15% with Haversine distance, Date/Time 10% with temporal conflict penalty, Unique Characteristics 10%). Configurable weights stored in `platform_settings`. Smart Report Assistant works deterministically locally and upgrades to OpenAI when `OPENAI_API_KEY` is configured. *Gap:* `analyzeItemImageMetadata()` is a filename/metadata heuristic only (no real perceptual hash or vision embedding yet).
9. **Claims, Ownership Verification, Chat, Notifications & Safe Handover (`claimController.js`, `chatController.js`, `notificationController.js`)**: Complete privacy isolation (claimant never sees finder's expected answers or private markings; public never sees meeting locations or private files), multi-claimant auto-dispute flagging requiring admin approval, dual-party handover confirmation generating `REC-` records and incrementing `recovery_count`/`trust_score`. *Defects:* Open redirects via unvalidated `return_to`; unverified `lost_report_id`/`match_id` ownership in `createClaim`; missing duplicate-handover check.
10. **Admin Panel, User Management, RBAC, Audit Logs & SMTP (`adminController.js`, `adminUserController.js`, `src/config/smtp.js`)**: Full user lifecycle management, FK-aware transactional deletion/anonymization, administrator password re-authentication for permanent deletion, session + Socket.IO termination on suspension/deletion/reset, immutable audit logs with reason & success/failure status, and verified centralized SMTP diagnostics.

---

## 4. End-to-End Test Results

### A. Automated Test Suite Execution (`npm test`)

Executed `node --test tests/unit/*.test.js tests/integration/*.test.js` on **2026-12-28**:

| Test File | Scope | Passed | Failed | Skipped |
|---|---|---:|---:|---:|
| `tests/unit/matching-and-privacy.test.js` | 9-attribute matching, AES-256-GCM privacy, PII detection, scam detector, prod config validation, SMS fallback | 9 | 0 | 0 |
| `tests/unit/smtp-config.test.js` | Centralized `.env` root path resolution, Nodemailer init, diagnostic secret redaction | 2 | 0 | 0 |
| `tests/integration/workflows.test.js` | Full E2E Lost/Found/Match/Claim/Dispute/Chat/Handover/Recovery + canonical routes & cross-type guard | 8 | 0 | 0 |
| `tests/integration/email-verification.test.js` | All 17 mandatory verification, cooldown, rate-limit, legacy migration, and prod demo-isolation cases | 6 | 0 | 0 |
| `tests/integration/admin-user-management.test.js` | RBAC, listing/search/filter/pagination/CSV, profile edit, suspend/session-revoke, resend/reset, SMTP diagnostics, soft/hard/anonymized delete, bulk actions | 7 | 0 | 0 |
| `tests/integration/mysql-auth-session.test.js` | Live AMPPS MySQL `/api/health`, dotted Gmail auth, session persistence across app restart, RBAC | 2 | 0 | 0 |
| `tests/integration/fallbacks-security.test.js` | Honest local mail/SMS/AI/reset fallbacks against live AMPPS MySQL | 2 | 0 | 0 |
| `tests/integration/security-and-audit.test.js` *(added in this audit)* | SQLi payloads, Stored & Reflected XSS escaping, IDOR across Match/Claim/Chat/Handover/Private Secrets, Password Reset edge cases, Socket.IO unauthenticated rejection | 5 | 0 | 0 |
| **Total** | **Full Suite (4.18 s)** | **41** | **0** | **0** |

### B. Live Browser End-to-End QA (`http://localhost:3000` on AMPPS MySQL 8.0)

Executed using strictly isolated disposable audit accounts (`audit.owner.e2e@example.com`, `audit.finder.e2e@example.com`, `audit.admin.e2e@example.com`) and live Gmail SMTP (`odd.good1234+lfqa@gmail.com`). All synthetic records were purged after QA, leaving `lostfinder_db` at its exact pre-audit baseline (`15` users, `22` lost reports, `24` found reports, `1` claim).

| Workflow Tested | Result | Verified Evidence |
|---|---|---|
| Registration → Real Gmail SMTP Verification Email → Resend Verification | **PASS** | Live `smtp.gmail.com:587` TLS+AUTH verified; real test email + registration email + resend email dispatched to Gmail; `/auth/check-inbox` rendered `"Check Your Inbox"` without local fallback link. |
| Lost Report (`LF-BD-2026-000049`) + Found Report (`LF-BD-2026-000050`) → Auto-Matching | **PASS** | Dependent Dhaka Division → District dropdown worked; automatic **78%** match created immediately on Found Report submission. |
| Claim Submission → Private Answer Concealment → Finder Approval | **PASS** | Claimant could NOT see `PRIVATE_CLASP_CODE_998` or `Near number 6` on `/claims/new/26` or `/claims/3`; Finder received notification, viewed side-by-side answers, and approved claim `CLM-2026-7K4S456514`. |
| User A ↔ User B Secure Chat & Notifications | **PASS** | Bidirectional messages delivered in `/chat/1`; Owner received `"Ownership Claim Approved"`, `"New Secure Message"`, and `"Safe Handover Scheduled"` notifications. |
| Safe Handover → Dual-Party Confirmation → Recovery Record | **PASS** | Finder scheduled `HND-2026-8IOI337189` and confirmed (`Partially Confirmed`); Owner confirmed → `Completed`, generated `REC-2026-9MZW894377`, transitioned both reports to `Recovered`. |
| Admin Role Management (`Moderator` RBAC) & User Suspension/Reactivation | **PASS** | SuperAdmin promoted Finder to `Moderator` (verified `/admin/users` `200`, `/admin/settings` `403`), suspended Owner (verified `403` blocked login with suspension reason), reactivated Owner, and verified green SMTP Diagnostics (`YES`/`SUCCESS`). |

**Missing Automated Test Coverage Identified:**
- Authenticated Socket.IO `chat:join` / `chat:send` cross-user unauthorized event test (currently only unauthenticated Socket.IO handshake is automated; authenticated socket events were verified in browser).
- `foundController.updateFoundReport` validation & edit test (currently only `lostController.updateLostReport` is tested in `workflows.test.js`).
- `servePrivateFile` (`GET /files/private/evidence/:id` and `item_image/:id`) path-traversal & outsider `403` HTTP test.
- Concurrent handover confirmation race-condition test.

---

## 5. Security Audit

| Domain | Status | Summary |
|---|---|---|
| **SQL Injection** | **PASS** | Parameterized queries (`?`) used consistently; all dynamic `ORDER BY` and table names come from strict whitelists. Verified with `' OR '1'='1`, `DROP TABLE`, and `UNION SELECT` payloads. |
| **Cross-Site Scripting (XSS)** | **PASS** | Zero unescaped user-controlled `<%-` tags in EJS; client-side `chat.js` uses `textContent`; Helmet CSP forbids inline scripts (`scriptSrc: ["'self'", ...]`). Stored & Reflected XSS payloads verified escaped. |
| **CSRF Protection** | **PASS (1 Medium cleanup issue)** | Synchronizer token with `crypto.timingSafeEqual` enforced globally on mutating requests and explicitly after Multer on multipart routes. *Gap:* Multer disk files persist if CSRF fails (`SEC-03`). |
| **IDOR** | **PARTIAL (1 Medium issue)** | Matches, Claims, Chat, Handovers, Reports, and Private Files enforce participant/owner/admin checks. *Gap:* `createClaim` trusts `req.body.lost_report_id` and `req.body.match_id` without ownership check (`SEC-02`). |
| **Open Redirect** | **FAIL (High)** | Unvalidated `req.body.return_to` in 3 endpoints allows external redirect (`SEC-01`, reproduced `302 https://evil.example/phish`). |
| **Broken Access Control / Privilege Escalation** | **PASS** | Server-side `requireStaff`, `requireAdmin`, `requireSuperAdmin`, target guards, self/last-Super-Admin protections, and admin password re-auth for permanent deletion all enforced and tested. |
| **Session Security & Auth Bypass** | **PASS** | Persistent MySQL session store, session regeneration on login, `HttpOnly`, `SameSite=lax`, `Secure` in production, instant session + socket revocation on suspension/deactivation/reset, mandatory email verification enforced on every request and socket handshake. |
| **Unsafe File Upload** | **PARTIAL (1 Medium issue)** | Strict MIME filter, magic-byte inspection, UUID filenames, 5 MB limit, and `storage/private/` isolation. *Gaps:* Orphaned files on CSRF/validation failure (`SEC-03`); no EXIF metadata stripping (`PERF-04`). |
| **Rate Limiting** | **PARTIAL (1 Medium issue)** | Auth, register, email verify, resend, AI, and admin routes are rate-limited. *Gap:* Profile OTP confirm, password reset OTP attempts, report/claim creation, and Socket.IO `chat:send` lack dedicated limiters (`SEC-04`). |
| **Sensitive Data Exposure** | **PASS** | AES-256-GCM encryption on private details/answers/IMEI/handover locations; public serializer strips contacts and fuzzes GPS; stack traces hidden in prod; SMTP diagnostics & errors redact credentials. |
| **Socket.IO Authorization** | **PASS (1 Low hardening note)** | Handshake validates session + active + email-verified user; `chat:join`/`chat:send` call `canAccessConversation`. *Note:* Re-checking `account_status` on `chat:send` (or using Redis adapter across nodes) adds defense-in-depth (`SEC-05`). |

### Detailed Security Findings

#### `SEC-01` — Open Redirect via Unvalidated `return_to` Parameter
- **Severity:** **High**
- **Evidence:** Live probe against `POST /notifications/1/read` with `return_to=https://evil.example/phish` returned `HTTP 302 Location: https://evil.example/phish`; `POST /safety/report` with `return_to=//evil.example/phish` returned `HTTP 302 Location: //evil.example/phish`.
- **Affected Files:**
  - `src/controllers/notificationController.js` (line 23)
  - `src/controllers/chatController.js` (lines 273, 300, 318)
- **Recommended Fix:** Create a shared helper `sanitizeRelativeRedirect(url, fallback)` requiring `typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\')` and use it everywhere `return_to` or `next` is redirected.
- **Testing Procedure:** Send authenticated POSTs with `return_to=https://evil.example`, `return_to=//evil.example`, and `return_to=/\evil.example`; assert `Location` falls back to `/notifications`, `/profile`, or `/dashboard`.

#### `SEC-02` — IDOR on `lost_report_id` and `match_id` in Claim Creation
- **Severity:** **Medium**
- **Evidence:** In `src/controllers/claimController.js` (lines 119–120, 178–180), `lost_report_id` and `match_id` from `req.body` are written directly to `claims` and `UPDATE matches SET status = 'claimed' WHERE id = ?` without verifying ownership. Upon handover completion (`chatController.js:445`), `lost_reports.report_status` for that `lost_report_id` is transitioned to `'recovered'`.
- **Affected Files:** `src/controllers/claimController.js` (lines 106–182)
- **Recommended Fix:** Before inserting, verify `lost_report_id` exists with `user_id = req.user.id AND deleted_at IS NULL`, and verify `match_id` exists with `found_report_id = foundId` and `lost_report_id` owned by `req.user.id` (otherwise reject with `403`/`400`).
- **Testing Procedure:** Attempt `POST /claims/new/:foundId` as User C supplying User A's `lost_report_id` and `match_id`; assert HTTP `400`/`403` and verify User A's match status remains unchanged.

#### `SEC-03` — Orphaned Files Left on Disk When Multipart Requests Fail CSRF or Validation
- **Severity:** **Medium**
- **Evidence:** `src/routes/reportRoutes.js` (lines 38–44, 54–63) and `src/routes/matchClaimRoutes.js` (lines 20–26) run Multer disk storage before `verifyCsrf` and controller validation. Neither `verifyCsrf` nor `validationResult(req)` unlinks `req.files` upon error.
- **Affected Files:** `src/middleware/csrf.js`, `src/controllers/lostController.js`, `src/controllers/foundController.js`, `src/controllers/claimController.js`
- **Recommended Fix:** Add a shared `cleanupUploadedFiles(req)` helper called inside `verifyCsrf` on failure, inside global error handler, and inside controller validation-error branches.
- **Testing Procedure:** Submit a multipart POST with a valid PNG and an invalid CSRF token (and another with short description); assert `403`/`400` and verify zero new files remain in `src/public/uploads/public/` or `storage/private/`.

#### `SEC-04` — Missing Rate Limiters on Profile OTP Confirmation, Password Reset OTP Attempts, & Socket.IO Chat
- **Severity:** **Medium**
- **Evidence:** `src/routes/index.js` lines 19–20 (`POST /profile/verify/request`, `POST /profile/verify/confirm`) have no rate limiter; `src/server.js` `chat:send` has no per-socket event throttle; `password_resets` has no attempt counter.
- **Affected Files:** `src/routes/index.js`, `src/middleware/rateLimit.js`, `src/controllers/authController.js`, `src/server.js`
- **Recommended Fix:** Apply a strict limiter (e.g., 10 req / 15 min) on `/profile/verify/*`, invalidate a `password_resets` token after 5 failed OTP guesses, and add a per-socket token-bucket throttle (e.g., max 20 messages / min) in `src/server.js`.
- **Testing Procedure:** Send rapid OTP confirmation attempts and assert HTTP `429` after threshold.

#### `SEC-05` — Stale `socket.user` State Across Multi-Process Deployments
- **Severity:** **Low**
- **Evidence:** `src/server.js` lines 31–44 cache `socket.user` on connect; while `sessionControlService.invalidateUserSessions` disconnects active sockets in single-process deployments, multi-worker scaling without `@socket.io/redis-adapter` would not disconnect sockets on other workers.
- **Affected Files:** `src/server.js`, `src/services/sessionControlService.js`
- **Recommended Fix:** Add `@socket.io/redis-adapter` when scaling beyond one Node process, or re-verify `account_status` on `chat:send` for high-assurance checks.
- **Testing Procedure:** Suspend a user while connected via Socket.IO and verify socket disconnection and rejection of subsequent `chat:send` events.

---

## 6. Integration Gap Analysis

*(Assessment only — no packages installed or integrated.)*

| Integration | Current Status | Business Value | Technical Requirements | Est. Complexity | Cost Considerations | Security / Privacy Implications | Priority |
|---|---|---|---|---|---|---|---|
| **1. OpenStreetMap + Leaflet** | **Already Integrated** (`main.js:132–184`, interactive pin picker + ~900m privacy circle on detail pages) | **High** — visual location context across Bangladesh | Consider self-hosted/commercial tile proxy or MapTiler/OSM attribution compliance at high traffic; geocoding search (Nominatim) optional | Low (polish only) | Free (OSM public tiles for modest traffic); \$0–\$25/mo for commercial tile tier | Exact GPS already fuzzed via `privacyService.fuzzCoordinates`; preserve strict `Referrer-Policy` | **P3** *(Already live; tile-provider upgrade only at high traffic)* |
| **2. Automated Database Backups** | **Not Implemented** (no `mysqldump` script, no schedule, no offsite copy, no restore drill) | **Critical** — protects all user reports, claims, evidence metadata, and audit logs from corruption/loss | Node/PowerShell/cron script running `mysqldump --single-transaction --routines`, gzip + AES encryption, retention policy (daily 14d / weekly 8w), offsite upload (S3/Backblaze B2), automated restore test | Low–Medium (1–2 days) | \$0 locally; \$1–\$5/mo for encrypted cloud backup bucket (B2/S3) | Backups contain encrypted PII & user hashes — MUST encrypt backups at rest and restrict bucket IAM | **P0 (Immediate)** |
| **3. Cloudinary or S3 Image Storage** | **Not Implemented** (local disk `src/public/uploads/public/` & `storage/private/`) | **High** — local disk does not survive ephemeral containers/PaaS redeploys and cannot scale horizontally; CDN accelerates mobile loads in Bangladesh | Storage adapter interface supporting S3/Cloudflare R2/Cloudinary; public bucket + CDN for item photos, **private bucket + short-lived signed URLs** for ownership evidence & sensitive finder images | Medium (3–4 days) | Cloudflare R2 (10 GB free, zero egress) or Cloudinary Free (25 credits/mo); AWS S3 ~\$2–\$10/mo initially | **Critical**: private evidence/ID photos must NEVER enter public CDN buckets; use private bucket + server-authorized signed URLs | **P1 (Pre-Scale)** |
| **4. Error Monitoring (Sentry / GlitchTip)** | **Not Implemented** (`console.error` only in `errorHandler.js`) | **High** — real-time alerting on 500 errors, DB timeouts, SMTP failures, and client JS exceptions | `@sentry/node` SDK in `app.js`/`errorHandler.js` with `beforeSend` scrubbing middleware | Low (0.5–1 day) | Sentry Developer Free tier (5,000 errors/mo) or self-hosted GlitchTip (\$0) | Must scrub `password`, `_csrf`, cookies, `SMTP_PASS`, `email_verification_token`, IMEI/NID fields before transmission | **P1 (Pre-Launch)** |
| **5. Bengali–English Search** | **Partially Implemented** (Bangla category/division names stored; Bangla color/category keywords in `matchingService`/`aiService`; search SQL only matches exact substring in `items`) | **High** — many Bangladesh users search in Bangla (`ফোন`, `মানিব্যাগ`, `ঢাকা`) or Banglish (`manibag`, `chabi`) while reports may be in English | Bilingual synonym dictionary + MySQL `FULLTEXT` index (or Meilisearch) + query normalization mapping common Bangla/Banglish/English item & location terms | Medium (2–3 days) | \$0 with MySQL `FULLTEXT` + synonym map; \$0–\$15/mo if self-hosting Meilisearch | Low privacy impact (operates strictly on public report fields; must exclude `private_item_details` and prod `is_demo = 1`) | **P1 (High Impact)** |
| **6. Firebase Cloud Messaging (FCM)** | **Not Implemented** (in-app Socket.IO + DB notifications + email only) | **Medium–High** — instant mobile push notifications when matches, claims, or messages arrive while browser is closed | Firebase project, `firebase-admin` SDK, `user_push_tokens` table, Web Push Service Worker, opt-in permission UX | Medium (3–4 days) | Free (Firebase Spark / FCM push delivery is free) | Push payloads appear on lock screens — **NEVER** include private details, phone numbers, meeting locations, or verification answers in notification bodies | **P2 (Post-Launch)** |
| **7. PWA Support** | **Not Implemented** (no `manifest.webmanifest`, no service worker, no offline fallback page) | **Medium** — installable home-screen experience on Android phones (dominant in Bangladesh) + faster repeat asset loads | `manifest.webmanifest`, app icons (192/512px), Service Worker caching static CSS/JS/icons + offline fallback page | Low–Medium (1–2 days) | \$0 | **Critical**: Service Worker must NEVER cache authenticated private pages (`/dashboard`, `/claims/*`, `/chat/*`, `/files/private/*`, `/admin/*`) | **P2 (Post-Launch)** |
| **8. Advanced AI Image Matching** | **Not Implemented** (`analyzeItemImageMetadata()` is a filename heuristic only) | **Medium** — helps match visually similar phones/bags/watches when text descriptions differ | Perceptual hashing (`pHash`) for near-duplicate/reused photo fraud detection + Vision embedding API (OpenAI Vision / Gemini Multimodal / CLIP) stored in vector index (`pgvector`/Qdrant) | High (1–2 weeks) | Perceptual hashing \$0; Vision API ~\$0.002–\$0.01 per uploaded image + vector store hosting | Must run **ONLY on public item photos** (never send private ID documents/receipts to third-party vision APIs without explicit consent & DPA); remain advisory only, never proof of ownership | **P3 (Future Phase)** |

---

## 7. Performance & Reliability Audit

### Live Benchmark Results (`http://localhost:3000` on AMPPS MySQL 8.0)

| Endpoint | HTTP Status | Latency (ms) | Payload (bytes) |
|---|---:|---:|---:|
| `GET /api/health` | 200 | 21.1 ms | 149 B |
| `GET /` (Homepage) | 200 | 21.7 ms | 42,187 B |
| `GET /items/lost` | 200 | 21.2 ms | 30,903 B |
| `GET /items/found` | 200 | 21.6 ms | 31,066 B |
| `GET /search?q=Samsung` | 200 | 20.6 ms | 18,902 B |
| `GET /api/v1/search?q=phone` | 200 | 10.4 ms | 6,499 B |
| `GET /api/v1/locations/divisions` | 200 | 4.7 ms | 868 B |
| **20 Concurrent Request Burst** | **20 / 20 HTTP 200** | **158.6 ms total (103.4 ms avg / 157.2 ms max)** | — |

### Performance & Reliability Gaps Identified

1. **`PERF-01` (Medium) — Synchronous Unbounded Matching Loop (`src/services/matchingService.js:390–460`)**:
   - `evaluateMatchesForReport` fetches *every* active report in the same category with no date window or row limit, and performs 2–4 sequential queries per candidate match inside `POST /lost` / `POST /found`.
   - *Fix:* Bound candidate query to recent window (e.g., ±180 days, `LIMIT 500`), batch-fetch existing matches, and execute matching asynchronously (`setImmediate` / job queue like BullMQ) so report submission stays < 100 ms at scale.
2. **`PERF-02` (Medium) — Leading-Wildcard `LOWER(...) LIKE '%...%'` Search (`src/controllers/apiController.js:110–115`)**:
   - Wrapping columns in `LOWER(...)` with `%keyword%` prevents B-tree index usage and triggers full-table scans on `items` as volume grows past 10k+ rows.
   - *Fix:* Add a MySQL `FULLTEXT` index on `items(item_name, brand, model, description)` and combine with prefix/indexed filters (`category_id`, `division_id`, `district_id`, `report_status`).
3. **`PERF-03` (Low) — Unpaginated Admin Moderation Lists & Correlated Homepage Category Counts**:
   - `adminController.js` (`listReportsAdmin`, `listClaimsAdmin`, `listFraudAndSafetyAdmin`) uses `LIMIT 150–200` without pagination; `homeController.js` runs 16×2 correlated subqueries on every homepage visit.
   - *Fix:* Add server-side pagination to admin moderation pages (matching `adminUserController.js`) and cache homepage stats/category counts for 30–60 seconds.
4. **`PERF-04` (Low) — No Server-Side Image Resizing, WebP Conversion, or EXIF Stripping**:
   - User-uploaded 4–5 MB camera JPEGs are stored and served verbatim (including camera EXIF GPS metadata!).
   - *Fix:* Add `sharp` post-upload pipeline to strip EXIF metadata (privacy win!), cap dimensions (e.g., 1200px max width), and generate compressed WebP thumbnails.
5. **`PERF-05` (Low) — Single-Process In-Memory Rate Limit & Socket.IO State**:
   - `express-rate-limit`, `socket.io`, and `mailService.js` diagnostics store state in Node process memory. Reliable for 1 instance; requires Redis (`rate-limit-redis`, `@socket.io/redis-adapter`) before multi-instance clustering.
   - *Memory Leak Check:* `DatabaseSessionStore` properly uses `this._timer.unref()` (`src/config/session.js:18`), Multer streams to disk (no memory buffering), and DB queries use a bounded `mysql2` pool (`connectionLimit: 10`). No memory leaks detected.

---

## 8. Database and Backup Audit

- **Schema & Referential Integrity (`lostfinder_db`, MySQL 8.0.46 InnoDB)**:
  - **34 normalized tables**, all using `utf8mb4_unicode_ci`, explicit primary keys, **73+ foreign-key constraints**, and `schema_migrations` tracking (`001` through `004` applied cleanly).
  - Dual-engine compatibility verified: all 4 migrations execute cleanly on both **AMPPS MySQL 8.0** and **`node:sqlite`** test fallback (`database/migrate.js`).
  - Index coverage is strong across high-traffic columns (`users`: 10 indexes, `lost_reports`: 10, `found_reports`: 10, `claims`: 8, `handover_records`: 8, `recovery_records`: 11, `audit_logs`: 5).
- **Backup & Restore Gap (`OPS-01` — High)**:
  - **Current State:** Zero automated backup script, zero scheduled `mysqldump` job, zero offsite backup target, and zero tested restore procedure.
  - **Recommended Setup:**
    1. Add `scripts/backupDatabase.js` invoking `mysqldump --single-transaction --quick --routines --triggers` into compressed timestamped archives (`backups/lostfinder_db_YYYYMMDD_HHMMSS.sql.gz`), optionally encrypted with AES-256.
    2. Schedule daily automated backups (Windows Task Scheduler locally / cron + S3/B2 lifecycle in production) with 14-day daily + 8-week weekly retention.
    3. Document & execute monthly restore drills into a disposable `lostfinder_restore_test` database to guarantee RPO ≤ 24h and RTO ≤ 30 min.

---

## 9. Confirmed Bugs & Defects Catalog

| ID | Severity | Title | Evidence | Affected Files | Recommended Fix | Testing Procedure |
|---|---|---|---|---|---|---|
| **BUG-01 / SEC-01** | **High** | Open Redirect via unvalidated `return_to` | Live probe: `POST /notifications/1/read` (`return_to=https://evil.example/phish`) → `302 https://evil.example/phish`; `POST /safety/report` (`return_to=//evil.example/phish`) → `302 //evil.example/phish` | `src/controllers/notificationController.js:23`, `src/controllers/chatController.js:273,300,318` | Validate `return_to` with shared relative-path sanitizer (`^\/[^/\\]`) | Automated test asserting external/protocol-relative `return_to` falls back to internal route |
| **BUG-02 / OPS-01** | **High** | No Automated DB Backup & Restore Pipeline | Inspected `package.json` & `scripts/` — no backup/restore utility exists | `scripts/`, `package.json`, `docs/` | Add `scripts/backupDatabase.js` + scheduled cron/Task Scheduler + restore drill doc | Run backup script, restore into scratch DB, verify table & row parity |
| **BUG-03 / SEC-02** | **Medium** | IDOR on `lost_report_id` / `match_id` during Claim submission | Code inspection of `createClaim` (`claimController.js:119,179`) accepts arbitrary IDs without owner check | `src/controllers/claimController.js:106–182` | Verify `lost_report_id` belongs to `req.user.id` and `match_id` matches both reports | Integration test posting another user's `lost_report_id`/`match_id` expects `400`/`403` |
| **BUG-04** | **Medium** | `updateFoundReport` ignores `foundValidation` errors | `reportRoutes.js:65` runs `foundValidation`, but `foundController.js:387–445` never calls `validationResult(req)` | `src/controllers/foundController.js:387–445` | Add `validationResult(req)` check mirroring `lostController.updateLostReport` | Submit `POST /found/:id/edit` with 1-char `item_name`; assert HTTP `400` and DB unchanged |
| **BUG-05 / SEC-03** | **Medium** | Orphaned Multer upload files on CSRF/validation failure | Multer writes to disk prior to `verifyCsrf` & `validationResult` without cleanup | `src/middleware/csrf.js`, `src/controllers/{lost,found,claim}Controller.js` | Unlink `req.files` on CSRF `403` and validation `400` | Submit invalid-CSRF multipart upload; assert `403` and 0 leftover files on disk |
| **BUG-06** | **Medium** | Duplicate Handover records allowed for same approved claim | `chatController.js:330–392` inserts into `handover_records` without checking for existing active/completed handover | `src/controllers/chatController.js:330–392` | Check existing `handover_records WHERE claim_id = ? AND status IN ('requested','scheduled','partially_confirmed','completed')` | Submit `POST /handover/claim/:id` twice; assert second redirects cleanly without creating duplicate row |
| **BUG-07 / SEC-04** | **Medium** | Missing rate limits on Profile OTP, Password Reset attempts & Socket.IO `chat:send` | Route & socket audit (`src/routes/index.js:19–20`, `src/server.js:63`) | `src/routes/index.js`, `src/middleware/rateLimit.js`, `src/controllers/authController.js`, `src/server.js` | Add OTP limiter, 5-try token invalidation, and per-socket message rate throttle | Exceed limit in automated test; assert `429` / socket ack error |
| **BUG-08** | **Low** | Unpaginated admin moderation tables & incomplete Upazila seed (132/495) | `adminController.js` hardcodes `LIMIT 150–200`; `upazilas` count = 132 | `src/controllers/adminController.js`, `database/seeds/bangladeshLocations.js` | Add pagination to admin reports/claims/safety; import complete 495-upazila official dataset | Verify pagination on 250+ seeded reports & verify all 495 upazilas load per district |
| **BUG-09** | **Low** | Navbar collapse breakpoint & minor `<select>` double arrow on Chromium | Observed during live browser E2E QA (`1440×900` navbar collapsed; Chromium `<select>` indicator) | `src/views/partials/header.ejs`, `src/public/css/main.css` | Adjust navbar flex spacing (`navbar-expand-lg` / compact pills) and normalize select appearance | Visual browser QA at `1440px`, `1280px`, `768px`, and `390px` |

---

## 10. Recommended Development Roadmap

### Phase 1 — Pre-Launch Security & Reliability Hardening (Week 1)
1. Fix `BUG-01` (Open Redirect sanitizer across all `return_to` redirects).
2. Fix `BUG-03` (`createClaim` `lost_report_id`/`match_id` ownership verification), `BUG-04` (`updateFoundReport` validation), `BUG-05` (Multer orphaned-file cleanup), `BUG-06` (duplicate handover guard), and `BUG-07` (OTP & Socket.IO rate limiting).
3. Implement `BUG-02` (automated `mysqldump` backup script + restore test).
4. Integrate Error Monitoring (Sentry/GlitchTip with PII scrubbing).
5. Run `npm run demo:cleanup -- --execute`, rotate Gmail App Password, and deploy behind HTTPS reverse proxy (Nginx/Caddy/Cloudflare) with `NODE_ENV=production`.

### Phase 2 — Scale, Performance & Bangladesh UX (Weeks 2–4)
1. Move image uploads to S3 / Cloudflare R2 (public CDN bucket + private signed-URL bucket) with `sharp` EXIF stripping & WebP resizing.
2. Add MySQL `FULLTEXT` indexes + Bengali/Banglish/English synonym search.
3. Expand Bangladesh dataset to all **495 official upazilas** and paginate Admin moderation tables.
4. Decouple matching engine to async background execution with date-window bounding.

### Phase 3 — Mobile Reach & Intelligent Recovery (Months 2–3)
1. Add PWA (`manifest.webmanifest` + static-only Service Worker) and Firebase Cloud Messaging push notifications (privacy-safe lock-screen bodies).
2. Integrate live Bangladesh SMS OTP gateway (SSL Wireless / BulkSMSBD / Twilio).
3. Add Redis adapter for multi-node Socket.IO & distributed rate limiting.
4. Add perceptual image hashing (`pHash`) for duplicate/fraud image detection and optional Vision embedding similarity on public photos.

---

## 11. Prioritized Action Plan

| Priority | Action Item | Owner / Area | Effort | Acceptance Criterion |
|---|---|---|---|---|
| **P0** | Sanitize all `return_to` redirects (`notificationController.js`, `chatController.js`) | Backend Security | 1 hr | External & `//` redirects return internal fallback; automated test passes |
| **P0** | Implement & test automated `mysqldump` backup + restore script | DevOps / DB | 4 hrs | Encrypted `.sql.gz` generated & restored cleanly into scratch DB |
| **P0** | Rotate exposed Gmail App Password in Google Account & `.env` | Operations | 15 min | Fresh App Password passes Admin **Test SMTP Connection** & inbox delivery |
| **P1** | Fix `createClaim` `lost_report_id`/`match_id` ownership check, `updateFoundReport` validation, duplicate handover guard, and Multer orphan cleanup | Backend | 4 hrs | New integration tests prove all 4 defects are eliminated |
| **P1** | Add OTP & Socket.IO rate limiters + `password_resets` 5-attempt cap | Backend Security | 3 hrs | Brute-force attempts receive `429` and invalidate token |
| **P1** | Add `sharp` EXIF stripping + WebP resizing for uploads | Backend / Privacy | 4 hrs | Uploaded camera photos have GPS EXIF stripped and < 300 KB size |
| **P1** | Add Sentry/GlitchTip error monitoring with PII scrubber | DevOps | 3 hrs | Forced 500 appears in error tracker with zero passwords/tokens |
| **P2** | Migrate uploads to Cloudflare R2 / S3 (public + private signed URLs) | Infrastructure | 2–3 days | Public & private uploads work across stateless restarts |
| **P2** | Add MySQL `FULLTEXT` + Bengali/Banglish search + complete 495 upazilas | Search / Data | 2–3 days | Bangla queries match English reports; all 495 upazilas selectable |
| **P2** | Add async matching queue + Admin moderation pagination + navbar polish | Performance / UX | 2 days | `POST /lost` < 100 ms under 10k reports; zero navbar collapse at `1440px` |
| **P3** | Add PWA, FCM push notifications, live BD SMS gateway, Redis clustering, & `pHash`/Vision image matching | Growth / AI | 2–3 weeks | Mobile installable PWA + real push/SMS + multi-node Socket.IO |
