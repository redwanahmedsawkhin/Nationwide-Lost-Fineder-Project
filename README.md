# LostFinder Bangladesh

> **"Lost Something? Let's Find It Together."**

**LostFinder Bangladesh** is a full-stack, privacy-first, AI-assisted nationwide Lost & Found recovery platform engineered for Bangladesh. Covering all **8 Divisions** and **64 Districts**, it connects people who have lost personal belongings with people who have found them through structured reporting, configurable weighted matching, encrypted private ownership verification, real-time internal chat, safe dual-confirmed handovers, and role-based administration.

---

## Key Features

- **Nationwide Bangladesh Geography**: All 8 Divisions, all 64 Districts with verified coordinates, Upazilas/Thanas, Local Areas, cascading dependent dropdowns, and Leaflet + OpenStreetMap map integration (exact GPS coordinates are never exposed publicly).
- **Structured Lost & Found Reporting**: Dedicated Lost and Found workflows with transactional unique Case IDs (`LF-BD-YYYY-XXXXXX`), 16 database-backed English/Bangla categories, and dual-zone image storage (public photos vs restricted private photos).
- **Privacy-First Architecture**:
  - Private finder identifying details, serial/IMEI numbers, verification expected answers, and handover venues are encrypted at rest with **AES-256-GCM**.
  - Private evidence and sensitive finder files are stored outside `src/public/` in `storage/private/` and served only via server-authorized streaming (`GET /files/private/:kind/:id`).
  - Public serializers strip phone numbers, emails, addresses, exact GPS coordinates, and private answers.
  - Real-time PII detector warns users against posting phone numbers, emails, NIDs, IMEIs, passport numbers, or bank cards publicly.
- **9-Attribute Configurable Weighted Matching Engine**: Automatically evaluates opposite-type active reports across Category (15%), Item Name (10%), Brand (10%), Model (10%), Color (5%), Description (15%), Location Proximity (15%), Date & Time (10%), and Unique Characteristics (10%), displaying matched, missing, and conflicting attributes.
- **Modular AI Services with Deterministic Fallbacks**:
  - **AI Smart Report Assistant**: Extracts structured item, brand, color, district, landmark, date, and time fields from natural language (optional OpenAI-compatible LLM or deterministic Bangladesh-aware fallback; always requires user review).
  - Semantic matching hook, image metadata analysis hook, duplicate report detector, and advance-fee scam pattern flagging (human moderator review required — never auto-bans).
- **Three Separated Verification Systems**:
  1. **Report Status**: `draft | pending_review | published | matched | under_verification | recovered | closed | rejected`
  2. **User Verification**: `unverified | phone_verified | email_verified | identity_verified`
  3. **Ownership Verification**: `not_submitted | pending | under_review | approved | rejected | disputed`
- **Multi-Claimant Dispute Handling & Safe Handover**: Automatically detects competing claims, escalates disputed cases for administrator approval, enables authorized-only Socket.IO real-time messaging, and requires **dual-party confirmation** before marking items Recovered and issuing a Recovery Record.
- **Role-Based Admin Command Center**: Real database KPIs, Chart.js analytics, User/Report/Claim/Category/Location/Fraud/Organization management, configurable platform settings, and immutable audit logs.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | HTML5, CSS3, Vanilla JS, EJS, Bootstrap 5, Bootstrap Icons, Leaflet + OpenStreetMap, Chart.js, Socket.IO Client |
| **Backend** | Node.js (>=20), Express.js 4, Socket.IO 4, Multer 2, Nodemailer, express-validator |
| **Database** | MySQL 8.x (`mysql2/promise`) primary + relational SQLite (`node:sqlite`, `PRAGMA foreign_keys = ON`) development fallback |
| **Security** | bcryptjs, express-session, Helmet (strict CSP), per-session cryptographic CSRF tokens, express-rate-limit, magic-byte file verification, AES-256-GCM encryption |
| **Testing** | Node.js built-in test runner (`node:test`) + Supertest |

---

## Prerequisites

- **Node.js** v20+ (verified on Node.js `v24.21.0`)
- **npm** v10+
- **MySQL 8.0+** (recommended for production). If MySQL is not installed locally in development, `DB_AUTO_FALLBACK=true` automatically uses Node's built-in `node:sqlite` relational fallback so you can run, migrate, seed, and test immediately.

---

## Installation & Setup

```bash
cd lostfinder-bangladesh
npm install
```

### Environment Configuration
Copy `.env.example` to `.env` and set your secrets and database credentials:

```bash
cp .env.example .env
```

Important variables in `.env`:
- `SESSION_SECRET`: 64-char random hex string (required in production)
- `DATA_ENCRYPTION_KEY`: 64-char hex string for AES-256-GCM field encryption (required in production)
- `DB_CLIENT`: `mysql` (default) or `sqlite`
- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`: MySQL connection settings
- `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`: Initial admin account for development seeding (**change immediately before production!**)
- `OPENAI_API_KEY`, `AI_PROVIDER`: Optional LLM provider configuration (`local` works with zero external API keys)
- `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`: Optional SMTP email delivery (falls back to dev console preview)

### Database Setup (AMPPS MySQL 8.x)
See the full [AMPPS Database Setup Guide](docs/AMPPS_DATABASE_SETUP.md) for step-by-step instructions.

1. Start **Apache** and **MySQL** in the **AMPPS Control Panel**.
2. Verify your credentials in `.env` (AMPPS defaults: `DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_USER=root`, `DB_PASSWORD=mysql`, `DB_NAME=lostfinder_db`).
3. Run migrations, seed data, and verify connectivity:
   ```bash
   npm run migrate
   npm run seed
   npm run db:test
   ```
   *(Or run `npm run db:setup` to execute both migrations and seeding. `npm run migrate` safely creates `lostfinder_db` if needed without ever dropping existing tables or records.)*

### Health Check Endpoint
- `GET http://localhost:3000/api/health` — verifies live application + MySQL database connectivity without exposing credentials.

### Starting & Restarting on Port 3000
```bash
npm start
# Or with auto-reload during development:
npm run dev
```
Open `http://localhost:3000` in your browser.

#### Checking Port 3000 Conflicts & Safe Restart (Windows PowerShell)
If `npm start` fails with `EADDRINUSE` on port `3000`, inspect the listening process before stopping anything:
```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen | ForEach-Object {
  Get-CimInstance Win32_Process -Filter "ProcessId = $($_.OwningProcess)" | Select-Object ProcessId, Name, CommandLine
}
```
Only stop the PID (`Stop-Process -Id <PID>`) if `CommandLine` confirms it is an older `lostfinder-bangladesh` `node src/server.js` instance; otherwise resolve the conflict cleanly without terminating unrelated services.

---

## Development Demo Credentials

All seeded demo records are explicitly marked (`is_demo = 1`) and carry a **Demo Sample** badge in the UI. **Change the admin password immediately in any non-local environment.**

| Role | Email | Password |
|---|---|---|
| **Administrator** | `admin@lostfinder.bd` | `ChangeMe@Admin2026!` *(from `.env`)* |
| **Demo User (Lost Owner)** | `tanvir.demo@lostfinder.bd` | `DemoUser@2026!` |
| **Demo User (Finder)** | `nusrat.demo@lostfinder.bd` | `DemoUser@2026!` |
| **Demo User (Chattogram)** | `kamrul.demo@lostfinder.bd` | `DemoUser@2026!` |
| **Demo User (Sylhet)** | `farhana.demo@lostfinder.bd` | `DemoUser@2026!` |

To change admin credentials in production: set `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` before initial seeding or reset the password via the authenticated password reset flow and deactivate/remove demo accounts.

---

## AI Configuration (Optional)

LostFinder Bangladesh runs fully without any external AI API key using deterministic local NLP extraction, lexical/weighted matching, and regex PII/scam scanners.
To enable an external OpenAI-compatible LLM for the Smart Report Assistant:

```env
AI_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

---

## Running Automated Tests

```bash
npm test
# Or run unit / integration suites separately:
npm run test:unit
npm run test:integration
```

---

## Project Structure

```text
lostfinder-bangladesh/
├── database/
│   ├── migrations/001_initial_schema.sql
│   ├── seeds/bangladeshLocations.js
│   ├── seeds/seed.js
│   ├── migrate.js
│   └── schema.sql
├── docs/
│   ├── SRS.md
│   ├── SYSTEM_ARCHITECTURE.md
│   ├── DATABASE_DESIGN.md
│   ├── API_DOCUMENTATION.md
│   ├── AI_ARCHITECTURE.md
│   ├── VERIFICATION_WORKFLOW.md
│   ├── IMPLEMENTATION_PLAN.md
│   ├── DEVELOPMENT_ROADMAP.md
│   └── TECHNICAL_DECISIONS.md
├── src/
│   ├── config/ (database.js, environment.js, session.js)
│   ├── controllers/ (home, auth, dashboard, lost, found, match, claim, chat, notification, admin, api)
│   ├── middleware/ (auth.js, csrf.js, errorHandler.js, rateLimit.js, upload.js)
│   ├── public/ (css/main.css, js/, uploads/public/)
│   ├── routes/ (index, auth, report, matchClaim, chat, admin, api)
│   ├── services/ (ai, audit, caseId, mail, matching, notification, privacy)
│   ├── views/ (partials, pages, auth, reports, dashboard, matches, claims, chat, admin)
│   ├── app.js
│   └── server.js
├── tests/
│   ├── unit/
│   └── integration/
├── .env.example
├── .gitignore
├── LICENSE
├── package.json
└── README.md
```

---

## Documentation Index

- [AMPPS MySQL Database Setup Guide](docs/AMPPS_DATABASE_SETUP.md)
- [Repair Audit & Diagnostic Report](docs/REPAIR_AUDIT.md)
- [Software Requirements Specification](docs/SRS.md)
- [System Architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Database Design & ER Diagram](docs/DATABASE_DESIGN.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [AI Architecture & Matching Model](docs/AI_ARCHITECTURE.md)
- [Ownership Verification & Handover Workflow](docs/VERIFICATION_WORKFLOW.md)
- [Implementation Plan](docs/IMPLEMENTATION_PLAN.md)
- [Development Roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Technical Decisions](docs/TECHNICAL_DECISIONS.md)
