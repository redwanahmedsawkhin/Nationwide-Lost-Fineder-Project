# Software Requirements Specification (SRS)
## LostFinder Bangladesh — Nationwide AI-Powered Lost & Found Management Platform

### 1. Purpose & Scope
LostFinder Bangladesh provides a structured, privacy-preserving web platform for residents and institutions across Bangladesh (8 Divisions, 64 Districts) to report lost and found personal belongings, discover high-confidence matches via weighted scoring, verify true ownership privately, communicate safely via internal chat, and complete dual-confirmed physical handovers.

### 2. User Roles & Permissions
| Role | Capabilities | Restrictions |
|---|---|---|
| **Guest** | Browse homepage, public Lost/Found reports, search/filter, view safe public details, register, log in | Cannot file reports, submit claims, open chat, or access private data |
| **Registered User** | File/edit/deactivate Lost & Found reports, upload photos, use AI Smart Report Assistant, view matches, submit claims & evidence, review claims on own Found items, real-time chat, schedule & confirm handovers, block/report users, manage profile | Cannot modify others' reports, cannot view private finder details/answers of others, cannot approve disputed claims or access `/admin` |
| **Administrator** | Full server-enforced access to `/admin`: KPI analytics, user management, report moderation, claim & dispute adjudication, category/location management, fraud/safety review, organization approval, platform settings, audit logs | Cannot suspend own active admin account |
| **Verified Organization (Foundation)** | Institutional partner records (`university`, `police_station`, `hospital`, `railway_station`, `bus_operator`, `business`) linked to `organization_members` | Never displayed as Verified without supporting evidence and explicit administrator approval |

### 3. Functional Requirements (Implemented)
- **FR-01 Authentication & Sessions**: Registration, login, logout, bcrypt password hashing, session regeneration on login, password reset & dev-only OTP verification (never exposed in production), RBAC middleware.
- **FR-02 Lost Reporting**: Full item & Bangladesh location capture, unique transactional Case ID (`LF-BD-YYYY-XXXXXX`), multiple public image uploads, optional encrypted serial/IMEI, edit/close/delete/recover lifecycle.
- **FR-03 Found Reporting**: Safe public description separated from encrypted `private_item_details`, custom finder verification questions with encrypted expected answers, separate public vs restricted private uploads.
- **FR-04 Bangladesh Location System**: Verified 8 Divisions, 64 Districts, Upazilas, and Local Areas with dependent cascading API dropdowns and Leaflet map integration with coordinate fuzzing on public views.
- **FR-05 Search & Filtering**: Parameterized SQL search across Lost/Found, category, brand, color, division, district, upazila, date range, keywords/Case ID, sorting, and pagination.
- **FR-06 Weighted Matching Engine**: Deterministic 9-attribute scoring model totaling 100%, auto-evaluated on create/update, avoiding duplicates, generating persistent + real-time match notifications.
- **FR-07 Ownership Verification & Disputes**: Claim submission, private Q&A, restricted evidence uploads, multi-claimant conflict detection -> `disputed` status requiring administrator resolution.
- **FR-08 Secure Chat & Notifications**: Case-linked Socket.IO real-time messaging with server-side participant authorization, user blocking, scam pattern flagging, and persistent notifications.
- **FR-09 Safe Handover & Recovery**: Encrypted private meeting venue/time, unique handover reference (`HND-...`), dual-party confirmation required to transition reports to `recovered` and create a `recovery_records` entry (`REC-...`).
- **FR-10 AI Integration**: Optional OpenAI-compatible provider with deterministic local fallback for Smart Report Assistant, PII scanning, duplicate detection, and advisory fraud flagging.

### 4. Non-Functional Requirements
- **Security**: Helmet strict CSP (no inline handlers), per-session timing-safe CSRF tokens, parameterized SQL, rate limiting, magic-byte file verification, path-traversal protection, AES-256-GCM encryption for private fields.
- **Privacy**: Zero public leakage of phone numbers, emails, exact GPS coordinates, NID/IMEI/serials, private answers, private evidence, or handover venues.
- **Usability & Accessibility**: Responsive mobile/tablet/desktop Bootstrap 5 layout, Inter + Noto Sans Bengali typography, semantic HTML landmarks, accessible form labeling, keyboard focus indicators, native modal dialogs.
