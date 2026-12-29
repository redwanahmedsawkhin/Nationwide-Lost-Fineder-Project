# LostFinder Bangladesh — Repair Audit & Diagnostic Report

**Audit Date:** 2026-12-27  
**Project Root:** `lostfinder-bangladesh/`  
**Environment:** Windows, Node.js `v24.21.0`, AMPPS (`C:\Program Files\Ampps\`, Apache + MySQL Community Server `8.0.46`)

---

## 1. Existing Implementation Inventory
- **Entry Point:** `src/server.js` (HTTP server + Socket.IO) wrapping `src/app.js` (Express 4 + EJS).
- **Authentication Layer:** `src/routes/authRoutes.js`, `src/controllers/authController.js`, `src/middleware/auth.js`, `src/middleware/csrf.js`, `src/config/session.js`, views in `src/views/auth/`.
- **Database Layer:** `src/config/database.js` (`mysql2/promise` + `node:sqlite` fallback), `database/schema.sql`, `database/migrations/001_initial_schema.sql`, `database/migrate.js`, `database/seeds/seed.js`, `database/seeds/bangladeshLocations.js`.
- **Feature Modules:** Lost & Found reporting, Search/Filter, 9-attribute Weighted Matching Engine, Ownership Claims & Verification, Real-Time Socket.IO Chat, Notifications, Safe Handover & Recovery, AI Smart Report Assistant, User Dashboard, and Admin Dashboard.

---

## 2. Root-Cause Diagnosis of Login Failure (Verified from Live Audit Logs)

Inspecting `users` and `audit_logs` in the existing database revealed the exact cause of the Login failure — **no assumptions were made**:

1. **Email Normalization Mismatch (Critical Bug — Root Cause of Login Failure)**
   - In `src/routes/authRoutes.js` line 12, `registerValidation` ran `express-validator`'s `.normalizeEmail()` with default options (`gmail_remove_dots: true`).
   - When a user registered with a Gmail address containing a dot (verified in audit logs: `ra.sawkhin@gmail.com` at `2026-12-27 14:44:54`), `.normalizeEmail()` silently stripped the dot and persisted `rasawkhin@gmail.com` in `users`.
   - `loginValidation` (line 22) and `postLogin` did **not** strip dots — they queried `LOWER(TRIM(email))` = `ra.sawkhin@gmail.com`.
   - Result: Immediately after logging out (`14:45:01`), every login attempt with the user's real email `ra.sawkhin@gmail.com` (`14:45:04`, `14:45:08`) returned `NULL` and failed with `"Invalid email or password."`
2. **Non-Persistent Session Store & Missing Explicit `req.session.save()` Before Redirect**
   - `src/config/session.js` used `express-session`'s in-memory `MemoryStore`, meaning sessions did not persist across server restarts and were not stored in MySQL.
   - `postRegister` and `postLogin` redirected immediately inside `req.session.regenerate(...)` without awaiting `req.session.save(...)`, which can cause race conditions with asynchronous persistent database session stores.
3. **Database Mismatch Against AMPPS MySQL**
   - AMPPS MySQL `8.0.46` is running on `127.0.0.1:3306` with user `root@localhost` and AMPPS default password (`mysql`), accepting TCP connections.
   - `.env` had `DB_PASSWORD=` (empty) and `DB_NAME=lostfinder_bangladesh` instead of `lostfinder_db`, causing `ER_ACCESS_DENIED_ERROR` and forcing fallback to SQLite rather than connecting to AMPPS MySQL.
   - Database `lostfinder_db` had not been created in AMPPS MySQL yet.

---

## 3. Database & MySQL 8.0 Compatibility Findings
1. **Missing `sessions` Table**: Required for persistent MySQL-backed sessions (`DatabaseSessionStore`).
2. **MySQL 8.0 SQL Syntax Defects Found During Code Audit**:
   - `src/controllers/chatController.js`: `MIN(100, trust_score + 10)` is valid in SQLite but throws a syntax/aggregate error in MySQL 8.0. Must be replaced with ANSI `CASE WHEN trust_score + 10 > 100 THEN 100 ELSE trust_score + 10 END`.
   - `src/controllers/adminController.js`: `ORDER BY (lost_cnt + found_cnt) DESC` referencing two SELECT aliases inside an arithmetic expression throws `ER_BAD_FIELD_ERROR` in MySQL 8.0. Must wrap in a derived subquery.
   - `database/migrate.js`: Safe setup script needed to create `lostfinder_db` automatically (`CREATE DATABASE IF NOT EXISTS`) when authorized, preserve existing records, and support migration `002_sessions_table.sql`.
3. **Missing `/api/health` Endpoint & DB Connection Test Script**:
   - `src/app.js` only had `/health` without a live DB `SELECT 1` probe; requirement calls for `GET /api/health` and a dedicated database connection test script (`database/testConnection.js`).

---

## 4. UI / Feature Completeness & Security Findings
1. **Live Search Suggestions & Loading States**: `/api/v1/search/suggestions` existed on the backend but was not wired to a `<datalist>` / live autocomplete UI + loading state on `/search` and homepage.
2. **Search Select Styling**: Minor duplicate dropdown indicator noted on `<select>` elements in earlier visual check; clean up CSS overrides if needed.
3. **Existing Real User Record Preservation**: Non-demo user `#6` (`Redwan Ahmed`, `+8801732376742`) exists in `storage/lostfinder_dev.sqlite`. Must be migrated safely into AMPPS MySQL `lostfinder_db` with the original dotted email `ra.sawkhin@gmail.com` restored and exact bcrypt hash preserved (never deleting user records).
4. **Security Hardening**: Keep strict Helmet CSP, timing-safe CSRF, bcrypt hashing, rate limiting on `/auth/login`, `/auth/register`, and password reset, `httpOnly` + `sameSite: 'lax'` cookies, and never leak DB credentials or stack traces in `/api/health` or error views.

---

## 5. Planned Repairs
1. Create `lostfinder_db` in AMPPS MySQL `8.0.46`, update `.env` and `.env.example`, and add `002_sessions_table.sql` + `database/testConnection.js`.
2. Implement persistent MySQL-compatible `DatabaseSessionStore` in `src/config/session.js`.
3. Fix email normalization bug in `src/routes/authRoutes.js` & `src/controllers/authController.js`, add explicit `req.session.save()` before redirects, and verify login/register/logout/session persistence across restarts on live AMPPS MySQL.
4. Fix MySQL 8.0 SQL compatibility in `chatController.js` and `adminController.js`.
5. Add `GET /api/health` with live MySQL ping and safe JSON output.
6. Wire search autocomplete suggestions & loading indicators on frontend search inputs.
7. Run complete automated unit, integration, MySQL connection, session-persistence, and live browser tests against AMPPS MySQL `lostfinder_db`.
8. Author `docs/AMPPS_DATABASE_SETUP.md` and update `README.md`.
