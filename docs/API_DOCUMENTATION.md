# API Documentation — LostFinder Bangladesh

All mutating web and API endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) require a valid per-session CSRF token via `_csrf` body field or `X-CSRF-Token` header.

## 1. Public Geography & Taxonomy APIs (`/api/v1`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Server & active database client health status |
| `GET` | `/api/v1/locations/divisions` | Public | List all 8 active Bangladesh divisions |
| `GET` | `/api/v1/locations/districts?division_id=<id>` | Public | List districts (filtered by division or all 64) |
| `GET` | `/api/v1/locations/upazilas?district_id=<id>` | Public | List upazilas/thanas for selected district |
| `GET` | `/api/v1/locations/local-areas?upazila_id=<id>` | Public | List local areas for selected upazila |
| `GET` | `/api/v1/categories` | Public | List active item categories (English & Bangla) |

## 2. Search APIs

| Method | Endpoint | Auth | Query Parameters |
|---|---|---|---|
| `GET` | `/api/v1/search` | Public | `type` (`all\|lost\|found`), `q`, `category_id`, `brand`, `color`, `division_id`, `district_id`, `upazila_id`, `date_from`, `date_to`, `sort` (`newest\|oldest\|event_desc\|event_asc`), `page`, `limit` |
| `GET` | `/api/v1/search/suggestions` | Public | `q` (min 2 chars) — returns matching item names & categories |

*Note*: Search responses pass through `privacyService.serializePublicReport`, stripping private details, contact info, and exact coordinates.

## 3. AI & Privacy APIs (Authenticated + Rate-Limited)

| Method | Endpoint | Auth | Request Body | Response |
|---|---|---|---|---|
| `POST` | `/api/v1/ai/parse-report` | User | `{ "text": "I lost a black Samsung phone near Faridpur Bus Terminal yesterday evening." }` | `{ provider, requiresUserReview: true, extracted: { ... }, privacyWarning }` |
| `POST` | `/api/v1/ai/check-privacy` | User | `{ "text": "..." }` | `{ hasSensitiveData, findings: [{ type, label, count, advice }] }` |

## 4. Authenticated Web & Case Workflows

| Route Group | Key Endpoints | Authorization |
|---|---|---|
| **Auth** | `GET/POST /auth/register`, `GET/POST /auth/login`, `POST /auth/logout`, `GET/POST /auth/forgot-password`, `POST /auth/reset-password` | Guest / User |
| **Dashboard & Profile** | `GET /dashboard`, `GET/POST /profile`, `POST /profile/verify/request`, `POST /profile/verify/confirm` | User |
| **Lost Reports** | `GET /lost`, `GET /lost/new`, `POST /lost`, `GET /lost/:id`, `GET/POST /lost/:id/edit`, `POST /lost/:id/status` | Public read / Owner or Admin write |
| **Found Reports** | `GET /found`, `GET /found/new`, `POST /found`, `GET /found/:id`, `GET/POST /found/:id/edit`, `POST /found/:id/status` | Public safe read / Owner or Admin write |
| **Matches** | `GET /matches`, `GET /matches/:id`, `POST /matches/:id/dismiss` | Match participant or Admin |
| **Claims & Private Files** | `GET /claims`, `GET/POST /claims/new/:foundId`, `GET /claims/:id`, `POST /claims/:id/review`, `GET /files/private/:kind/:id` | Claimant / Finder / Admin (strictly scoped) |
| **Chat & Safety** | `GET /chat`, `POST /chat/claim/:claimId`, `GET /chat/:id`, `POST /chat/:id/messages`, `POST /safety/block`, `POST /safety/unblock`, `POST /safety/report` | Conversation participant or Admin |
| **Handover** | `POST /handover/claim/:claimId`, `POST /handover/:handoverId/confirm` | Approved Claim Owner or Finder |
| **Notifications** | `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /api/v1/notifications/unread-count` | User |
| **Admin** | `/admin`, `/admin/users`, `/admin/reports`, `/admin/claims`, `/admin/categories`, `/admin/locations`, `/admin/safety`, `/admin/organizations`, `/admin/settings` | **Admin only (server-enforced)** |
