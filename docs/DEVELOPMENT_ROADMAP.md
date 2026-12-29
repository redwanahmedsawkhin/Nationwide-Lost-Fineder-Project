# LostFinder Bangladesh — Development Roadmap

Status legend:
- `[ ]` Not Started
- `[~]` In Progress
- `[x]` Implemented and Tested
- `[!]` Blocked
- `[D]` Documented Development Placeholder

---

## Phase 1 — Project Foundation
- [x] Workspace inspection & root directory creation (`lostfinder-bangladesh/`)
- [x] Planning documents (`IMPLEMENTATION_PLAN.md`, `DEVELOPMENT_ROADMAP.md`, `TECHNICAL_DECISIONS.md`)
- [x] Node.js initialization (`package.json`, `.env.example`, `.gitignore`, `LICENSE`)
- [x] Express configuration, security middleware (Helmet CSP, CSRF, rate limit, sessions)
- [x] Database abstraction (`mysql2/promise` primary + `node:sqlite` dev fallback)
- [x] Complete SQL schema (`database/schema.sql`), migrations, and seed scripts
- [x] Shared EJS layouts, responsive navigation, footer, design system CSS

## Phase 2 — Authentication & RBAC
- [x] User registration with server-side validation & bcrypt hashing
- [x] Login, logout, session regeneration, account status checks
- [x] Password reset workflow & development-only OTP provider (disabled in production)
- [x] Role-based access control middleware (Guest, User, Admin, Verified Org foundation)
- [x] User profile management & verification indicators

## Phase 3 — Core Reporting & Bangladesh Locations
- [x] Database-backed 16 item categories (English & Bangla)
- [x] Verified Bangladesh geography (all 8 Divisions, all 64 Districts, Upazilas, Local Areas) & dependent dropdown API
- [x] Leaflet + OpenStreetMap location picker (publicly fuzzes exact coordinates)
- [x] Unique transactional Case ID generator (`LF-BD-YYYY-XXXXXX`)
- [x] Lost Report workflow (create, edit, deactivate, mark recovered, images)
- [x] Found Report workflow (public description + encrypted private identifying details + restricted private image uploads)

## Phase 4 — Search & AI-Assisted Matching Engine
- [x] Advanced parameterized search & multi-filter system with pagination & sorting
- [x] 9-attribute configurable weighted matching engine
- [x] Automatic match calculation on report create/update
- [x] Match breakdown UI (percentage, matched/missing/conflicting attributes)
- [x] Automatic match notifications

## Phase 5 — Ownership Verification System
- [x] Claim submission workflow
- [x] Finder private verification questions & encrypted claimant answers (expected answers hidden from claimants)
- [x] Private ownership evidence upload & access-controlled download
- [x] Three separate status systems (Report Status, User Verification, Ownership Verification)
- [x] Multi-claimant support & disputed claim handling requiring administrator review

## Phase 6 — Communication, Notifications & Safe Handover
- [x] Authorized-only conversation creation & history
- [x] Real-time messaging with Socket.IO (server-side session & participant validation)
- [x] User blocking & message/post safety reporting
- [x] Persistent in-app notifications + real-time badge updates + Nodemailer hook
- [x] Safe handover workflow (encrypted private venue, unique reference, dual-party confirmation, recovery record)

## Phase 7 — AI Integration & Privacy Guard
- [x] Modular AI provider architecture (OpenAI-compatible optional API + deterministic fallback)
- [x] AI Smart Report Assistant (natural language → form field extraction with mandatory user review)
- [D] External LLM / Vision API live invocation (modular provider & fallback implemented; requires `OPENAI_API_KEY` to call external models)
- [x] Duplicate report detection & scam pattern flags (human-in-the-loop only)
- [x] Sensitive information detector (NID, IMEI, phone, email, bank card, passport)

## Phase 8 — Administration & Verified Organizations
- [x] Server-protected Admin Dashboard with real DB KPIs & Chart.js analytics
- [x] User, Lost Report, Found Report, Category, Location, Claim, Fraud, Dispute management
- [x] Verified Organization workflow foundation (pending → evidence-backed admin approval)
- [x] Platform settings (including matching weights) & immutable Audit Logs

## Phase 9 — Testing, Browser Verification & Documentation
- [x] Automated unit test suite (`tests/unit/*.test.js` — 7 tests passing)
- [x] Automated integration & security/privacy test suite (`tests/integration/workflows.test.js` — 7 end-to-end suites passing)
- [x] Live browser verification of key workflows & responsive layouts
- [x] Complete documentation (`README.md`, `SRS.md`, `SYSTEM_ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `API_DOCUMENTATION.md`, `AI_ARCHITECTURE.md`, `VERIFICATION_WORKFLOW.md`)

---

## Documented Development Placeholders / External Configuration Requirements
- `[D]` **MySQL 8.x Server**: MySQL is not installed on the local development host. Complete MySQL `mysql2/promise` driver, DDL (`database/schema.sql`), and migrations are implemented; local runtime & tests execute against the built-in `node:sqlite` relational adapter (`PRAGMA foreign_keys = ON`).
- `[D]` **External LLM / Vision Provider**: Set `AI_PROVIDER=openai` and `OPENAI_API_KEY` in `.env` to activate external LLM extraction; deterministic local Bangladesh-aware fallback is active by default.
- `[D]` **SMTP Email & SMS OTP Gateway**: Set `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` for live email delivery. Development OTP preview is active only when `NODE_ENV !== 'production'` and `OTP_PROVIDER=dev`.
