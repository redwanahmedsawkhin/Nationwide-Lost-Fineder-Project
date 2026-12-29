# LostFinder Bangladesh — Implementation Plan

## 1. Executive Summary
**LostFinder Bangladesh** ("Lost Something? Let's Find It Together.") is a full-stack nationwide Lost & Found recovery platform engineered for Bangladesh. It combines structured Bangladesh geographic hierarchy (8 Divisions → 64 Districts → Upazilas → Local Areas), privacy-first Found reporting, a configurable 9-attribute weighted matching engine, secure ownership verification with multi-claimant dispute support, real-time Socket.IO messaging, controlled safe-handover workflows, modular AI assistance with deterministic fallbacks, and role-based administration with audit logging.

---

## 2. Workspace Inspection Findings
- **Workspace**: `c:\Users\REDWAN AHMED SAWKHIN\Desktop\Lost FInder Project` (initially empty).
- **Runtime**: Node.js `v24.21.0`, npm `11.19.0`.
- **Database Availability**: MySQL/MariaDB server is not installed on the local development host (port 3306 closed, no MySQL binaries or services found).
- **Architectural Mitigation**: Full MySQL 8.x support via `mysql2/promise` + MySQL DDL (`database/schema.sql`, `database/migrations/`) is the primary database layer. To ensure complete end-to-end development, migration execution, seeding, automated testing, and live browser validation without a local MySQL daemon, `src/config/database.js` includes a transparent relational SQLite development fallback powered by Node 24's built-in `node:sqlite` (`PRAGMA foreign_keys = ON`) exposing an identical parameterized `query / execute / transaction` contract.

---

## 3. System Architecture Overview

```
Browser (EJS + Bootstrap 5 + Bootstrap Icons + Leaflet + Chart.js + Socket.IO Client)
        │
        ▼
Express.js 4 Application (Helmet CSP, Session, CSRF, Rate Limiting, Multer)
        │
        ├── Web Routes (SSR EJS Views: Public, Auth, Reports, Dashboard, Matches, Claims, Chat, Admin)
        ├── REST API Routes (/api/v1/*: Locations, Categories, Search, Matches, AI Assistant, Notifications, Uploads)
        └── Socket.IO Server (Session-authenticated real-time Chat + Live Notifications)
                │
                ▼
         Service Layer
         ├── matchingService (9-attribute weighted scoring + conflict/missing analysis + semantic hook)
         ├── aiService (Configurable OpenAI/LLM provider + deterministic NLP/privacy/fraud fallbacks)
         ├── privacyService (Public serializers, PII/NID/IMEI/Phone detector, AES-256-GCM encryption for private fields)
         ├── caseIdService (Transactional unique Case IDs: LF-BD-YYYY-XXXXXX)
         ├── notificationService (Persistent DB notifications + Socket.IO push + Nodemailer hook)
         ├── verificationService (Claims, private Q&A comparison, multi-claimant disputes)
         ├── handoverService (Handover references, dual-party confirmation, recovery records)
         └── auditService (Immutable administrative & security audit trail)
                │
                ▼
         Model / Repository Layer (Parameterized SQL only)
                │
                ▼
         Database Abstraction (`mysql2/promise` primary | `node:sqlite` dev fallback)
```

---

## 4. Application Modules & Dependency Graph

| Phase | Module | Depends On | Key Deliverables |
|---|---|---|---|
| 1 | Foundation & Database | None | `package.json`, `.env.example`, `src/config/*`, `database/schema.sql`, migrations, seeds, EJS layouts/navbar/footer, error handlers |
| 2 | Authentication & RBAC | Phase 1 | Register, login, logout, bcrypt, sessions, password reset & dev OTP, RBAC middleware (`requireAuth`, `requireRole`, `requireAdmin`), account status checks |
| 3 | Core Reporting & Locations | Phase 1, 2 | 16 Categories, 8 Divisions + 64 Districts + Upazilas + Local Areas API/dropdowns, Leaflet map picker, Lost & Found workflows, private finder details, Multer image uploads (public vs private), Case ID generator |
| 4 | Search & Matching Engine | Phase 3 | Parameterized multi-filter search with pagination & sorting, 9-attribute weighted matching engine, automatic match evaluation on create/update, match breakdown UI |
| 5 | Ownership Verification | Phase 3, 4 | Claim submission, private verification questions/answers, private evidence upload (access-controlled route), reviewer/finder evaluation, multi-claimant dispute workflow, 3 distinct status systems |
| 6 | Communication & Recovery | Phase 2, 5 | Authorized-only conversations, Socket.IO real-time messaging, blocking/reporting, persistent + real-time notifications, safe handover requests, dual-party confirmation, recovery records |
| 7 | AI Services & Privacy Guard | Phase 3, 4, 6 | Smart Report Assistant (`/api/v1/ai/parse-report`), semantic matching hook, image analysis hook, duplicate/fraud flagging assistance, sensitive data detector (NID, IMEI, phone, card, email) |
| 8 | Admin Dashboard & Orgs | Phase 1–7 | Admin KPIs, Chart.js analytics, User/Report/Claim/Category/Location/Fraud/Dispute/Organization management, Platform settings, Audit logs |
| 9 | Testing & Documentation | Phase 1–8 | Unit & integration tests (Node built-in test runner + Supertest), security & privacy verification, live browser verification, full `docs/` & `README.md` |

---

## 5. Database Relationships Summary
28 normalized relational tables covering:
- **Identity & Access**: `roles`, `users`, `user_profiles`, `password_resets`, `user_blocks`
- **Taxonomy & Geography**: `categories`, `divisions`, `districts`, `upazilas`, `local_areas`
- **Reporting & Media**: `items`, `lost_reports`, `found_reports`, `item_images`, `private_item_details`
- **Matching & Verification**: `matches`, `claims`, `verification_questions`, `verification_answers`, `ownership_evidence`
- **Communication & Recovery**: `conversations`, `messages`, `notifications`, `handover_records`, `recovery_records`
- **Trust, Organizations & Governance**: `user_reports`, `fraud_flags`, `organizations`, `organization_members`, `platform_settings`, `audit_logs`

---

## 6. Security & Privacy Architecture
- **Authentication**: `bcrypt` (cost 10+), `express-session` with `httpOnly`, `sameSite: 'lax'`, session regeneration on login, secure cookie flag in production.
- **CSRF Protection**: Cryptographic per-session CSRF token middleware validated on all mutating web routes (`POST`, `PUT`, `PATCH`, `DELETE`), supporting both form body (`_csrf`) and `X-CSRF-Token` header.
- **XSS & Headers**: `helmet` with strict CSP (no inline event handlers), EJS auto-escaping (`<%= %>`), server-side input sanitization.
- **SQL Injection**: 100% parameterized queries (`?` placeholders); whitelisted `ORDER BY` columns.
- **Rate Limiting**: `express-rate-limit` on auth endpoints, AI endpoints, and general API routes.
- **Privacy Segregation**:
  - Public item photos stored in `src/public/uploads/public/` with safe UUID filenames and magic-byte/MIME validation.
  - Private finder photos & ownership evidence stored outside `public/` in `storage/private/` and streamed ONLY after strict server-side authorization checks (`GET /files/private/:id`).
  - Sensitive private details encrypted at rest using AES-256-GCM (`privacyService`).
  - Public serializers strip phone numbers, emails, addresses, IMEI/NID/serials, exact coordinates, and private answers.

---

## 7. Weighted Matching Algorithm
Configurable weights totaling 100%:
1. Category Similarity — 15%
2. Item Name Similarity — 10%
3. Brand Similarity — 10%
4. Model Similarity — 10%
5. Color Similarity — 5%
6. Description Similarity — 15%
7. Location Proximity (Division/District/Upazila + Haversine when coordinates exist) — 15%
8. Date & Time Similarity (temporal plausibility: found >= lost preferred, decay over days) — 10%
9. Unique Characteristics Similarity — 10%

Outputs: overall score (0–100), per-attribute breakdown, `matched_attributes`, `missing_attributes`, and `conflicting_attributes`.

---

## 8. Testing Strategy
- **Unit Tests (`tests/unit/`)**: Matching engine scoring & edge cases, privacy/PII detection & encryption, AI fallback extraction, Case ID generation, status transitions.
- **Integration Tests (`tests/integration/`)**: End-to-end HTTP workflows via Supertest against an isolated test database covering all 15 required scenarios (registration, login, auth, RBAC, lost/found reporting, editing, search/filter, matching, claims, verification, notifications, handover, admin auth, privacy restrictions, invalid inputs, unauthorized access, duplicates, invalid uploads, multiple claimants, conflicting answers).
- **Browser Verification**: Live verification of homepage, registration/login, lost/found reporting with dependent Bangladesh dropdowns & AI Smart Assistant, search, match view, claim submission, chat, and admin dashboard.
