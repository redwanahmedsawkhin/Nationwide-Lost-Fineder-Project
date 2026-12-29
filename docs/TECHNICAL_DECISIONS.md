# LostFinder Bangladesh — Technical Decisions

## TD-001: Primary MySQL (`mysql2/promise`) with Built-in `node:sqlite` Development Fallback
- **Context**: The platform specification requires MySQL with `mysql2`, foreign keys, indexes, migrations, and transactions. Workspace inspection revealed no local MySQL or MariaDB service on this Windows host.
- **Decision**: Implement `mysql2/promise` as the first-class database driver with complete MySQL 8.x DDL (`database/schema.sql` and `database/migrations/`), while providing a thin relational SQLite adapter (`node:sqlite`, native in Node 24) behind the identical async `query(sql, params)`, `execute(sql, params)`, and `transaction(fn)` API in `src/config/database.js`.
- **Consequences**:
  - All SQL in models uses standard ANSI parameterized SQL (`?` placeholders) compatible with both MySQL and SQLite.
  - Foreign keys (`PRAGMA foreign_keys = ON` in SQLite; `InnoDB` foreign keys in MySQL) and transactions are strictly enforced in both engines.
  - Full automated testing and live browser verification can run immediately on any machine without requiring MySQL installation first, while switching `DB_CLIENT=mysql` connects directly to MySQL 8.x.

## TD-002: Server-Side Rendered EJS + Bootstrap 5 + Vanilla Modern JS
- **Context**: Requirements specify HTML5, CSS3, JS, EJS, Bootstrap 5 / Tailwind, Bootstrap Icons / Lucide Icons, Fetch API, Leaflet, and Chart.js.
- **Decision**: Use EJS with reusable layout partials, Bootstrap 5 + Bootstrap Icons (with custom brand design tokens `#163A5F`, `#0F9D94`, `#F59E0B`, `#F7F9FC`, `#172B4D`, Inter + Noto Sans Bengali), and modern progressive-enhancement vanilla JS (native `<dialog>`, `<search>`, `:user-invalid`, Fetch API, Socket.IO client). No inline JS handlers (`onclick=...`) to maintain strict Helmet CSP compliance.
- **Consequences**: Fast initial render, strong SEO for public lost/found pages, zero frontend build step fragility, and strict CSP compatibility.

## TD-003: Dual-Zone File Storage (Public vs Private Access-Controlled)
- **Context**: Found reports and ownership claims include sensitive evidence (receipts, hidden markings, serial/IMEI photos) that must never be publicly accessible.
- **Decision**:
  - Public item images go to `src/public/uploads/public/` with randomized UUID filenames and verified MIME/magic bytes.
  - Private evidence & sensitive finder images go to `storage/private/` (outside static webroot) and are served exclusively through `GET /files/private/:id` after verifying session identity and case ownership/reviewer/admin authorization.
- **Consequences**: Direct URL guessing or path traversal cannot leak private verification images.

## TD-004: Field-Level Encryption for Private Identifying Details
- **Context**: Private finder details, IMEI/serial numbers, and private handover coordinates must be protected even if database snapshots are inspected.
- **Decision**: Encrypt sensitive columns in `private_item_details` and private handover notes using AES-256-GCM via Node's built-in `crypto` module, keyed by `DATA_ENCRYPTION_KEY` from environment variables.
- **Consequences**: Plaintext secrets are never stored in the database and never serialized into public responses.

## TD-005: Custom Per-Session Synchronizer CSRF Token Middleware
- **Context**: Popular legacy `csurf` package is deprecated/unmaintained.
- **Decision**: Implement a lightweight, cryptographically secure synchronizer token middleware (`src/middleware/csrf.js`) using `crypto.randomBytes(32)` stored in `req.session.csrfToken` and compared via `crypto.timingSafeEqual` on all mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`), supporting both `_csrf` form fields (including multipart/form-data via query/header fallback before Multer or post-Multer verification) and `X-CSRF-Token` headers.
- **Consequences**: Zero deprecated dependencies, full compatibility with multipart file uploads and Fetch API calls.

## TD-006: Modular AI Service with Deterministic Local Fallbacks
- **Context**: AI features (Smart Report Assistant, semantic matching, image analysis, fraud & PII detection) must work with an optional OpenAI-compatible API key and degrade gracefully when unconfigured.
- **Decision**: Design `src/services/aiService.js` with a clean provider interface (`AI_PROVIDER=openai|local`). When `OPENAI_API_KEY` is configured and enabled, it invokes the configured Chat Completions endpoint with strict JSON schema output and timeouts; when unavailable or on error, it falls back deterministically to a rule-based + Bangladesh-aware NLP extractor (brands, categories, colors, 64 districts/8 divisions, relative dates/times, regex PII patterns, Jaccard/trigram text similarity, and duplicate detection).
- **Consequences**: Core app never breaks without API keys, never fabricates missing fields, and never auto-approves claims or auto-bans users.

## TD-007: Three Strictly Separated Verification Status Systems
- **Context**: Report moderation, user account verification, and ownership claim verification must never be conflated.
- **Decision**: Model three independent columns/enums:
  1. `report_status`: `draft | pending_review | published | matched | under_verification | recovered | closed | rejected`
  2. `user_verification_status` (plus boolean flags `is_email_verified`, `is_phone_verified`, `is_identity_verified`): `unverified | phone_verified | email_verified | identity_verified`
  3. `claim_status` (`ownership_verification`): `not_submitted | pending | under_review | approved | rejected | disputed`
- **Consequences**: Clean state machines with server-enforced transition rules and auditability.
