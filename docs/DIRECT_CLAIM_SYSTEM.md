# LostFinder Bangladesh — Direct Claim & Quick Found Item System

This document describes the architecture, database changes, user workflows, status state machine, and security controls for the **Direct Claim & Quick Found Item Workflow** integrated directly into LostFinder Bangladesh's existing Claims, Messaging, Notifications, and Handover infrastructure.

---

## 1. Architectural Approach (Unified Claim System)

Rather than creating a duplicate or parallel claim system, Migration `007` extends the existing `claims`, `handover_records`, `recovery_records`, `ownership_evidence`, `conversations`, and `notifications` tables so that **all three claim types** share one unified, strictly authorized pipeline:

| `claim_type` | Linked Report | Use Case |
|---|---|---|
| `FOUND_BY_CLAIMANT` | `lost_report_id` (`found_report_id = NULL`) | **"I Found This Item"** — Someone physically possesses an item matching a Lost Report and wants to return it directly without creating a separate Found Report. |
| `OWNER_CLAIM` | `lost_report_id` (`found_report_id = NULL`) | **"This Item Belongs to Me"** — Someone recognizes their own belonging in another user's Lost Report and submits private identifying proof. |
| `FOUND_REPORT_CLAIM` | `found_report_id` (+ optional `lost_report_id`) | Legacy Found-Report ownership claim (100% preserved). |

---

## 2. Database Changes (Migration `007`)

- **MySQL 8.0+ Migration:** [`database/migrations/007_direct_claims_workflow.sql`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/database/migrations/007_direct_claims_workflow.sql)
- **SQLite 3 Companion:** [`database/migrations/007_direct_claims_workflow.sqlite.sql`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/database/migrations/007_direct_claims_workflow.sqlite.sql)

### Schema Updates
1. **`claims`**:
   - Relaxed `found_report_id` to `NULL` so Direct Claims link cleanly to `lost_report_id` without fabricating a Found Report.
   - Added `claim_type ENUM('FOUND_REPORT_CLAIM','FOUND_BY_CLAIMANT','OWNER_CLAIM') NOT NULL DEFAULT 'FOUND_REPORT_CLAIM'`.
   - Expanded `claim_status` to support `pending`, `under_review`, `more_info_required`, `approved`, `accepted`, `rejected`, `cancelled`, `completed`, `disputed`.
   - Added `has_item_physically`, `found_location_text`, `found_date`, `private_identifying_feature_encrypted`, `claimant_message`, `internal_notes_encrypted`, `rejection_reason`, `more_info_request_note`, `more_info_response`.
   - Added indexes `idx_claims_lost (lost_report_id)` and `idx_claims_type_status (claim_type, claim_status)`.
2. **`claim_status_history`** (new additive audit timeline table):
   - `id`, `claim_id` (FK → `claims(id) ON DELETE CASCADE`), `from_status`, `to_status`, `changed_by` (FK → `users(id)`), `note` (participant-safe note; NEVER contains `internal_notes`), `created_at`.
3. **`handover_records` & `recovery_records`**:
   - Relaxed `found_report_id` to `NULL` while preserving all foreign keys and the Phase 1 `uq_handover_active_claim (active_claim_lock)` race-condition lock.
4. **`notifications`**:
   - Expanded `type` ENUM with `claim_more_info`, `claim_cancelled`, and `claim_under_review`.

All existing claims, reports, handovers, recoveries, and user accounts were preserved intact.

---

## 3. User Workflows & Routes

### A. Lost Item Details Page (`GET /lost/:id`)
Non-owner viewers of an active Lost Report see two clearly distinguishable primary actions in the Action Center:
- **I Found This Item** → `GET /items/lost/:lostId/claim/found` (emerald CTA)
- **This Item Belongs to Me** → `GET /items/lost/:lostId/claim/owner` (blue CTA)

Guests are directed cleanly through `/auth/login?next=...` back to the selected form. Owners never see self-claim buttons; instead, they see incoming **Claim Requests** linked directly on their Lost Report page and Dashboard.

### B. Quick Found Item Claim (`FOUND_BY_CLAIMANT`)
- **Route:** `GET / POST /items/lost/:lostId/claim/found`
- **Form ([`direct-found.ejs`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/views/claims/direct-found.ejs)):**
  - *Do you currently have this item?* (`Yes`/`No` radio group). Selecting **No** displays an explanation and is strictly rejected server-side (`HTTP 400`) with uploaded file cleanup so the system never falsely records physical possession.
  - *Where did you find it?* (required, 3–255 chars)
  - *When did you find it?* (required date, not in the future)
  - *Upload an item photo* (optional JPG/PNG/WebP up to 5 MB; stored in `storage/private/` as `ownership_evidence`)
  - *Message to the original owner* (optional)
- **Effects:** Creates `claims` (`PENDING`), records `claim_status_history`, opens a private `conversations` thread without exposing phone/email, transitions the Lost Report to `under_verification` if previously `published`/`matched`, sends a real-time + DB notification to the owner, and logs an audit record.

### C. Direct Ownership Claim (`OWNER_CLAIM`)
- **Route:** `GET / POST /items/lost/:lostId/claim/owner`
- **Form ([`direct-owner.ejs`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/views/claims/direct-owner.ejs)):**
  - *Why do you believe this item is yours?* (required, 15–2000 chars)
  - *Describe a private identifying feature not publicly visible* (required, 10–1000 chars, AES-256-GCM encrypted at rest)
  - *Supporting photo or proof* (optional JPG/PNG/WebP/PDF up to 5 MB; private storage)
  - *Additional message* (optional)
- Explicit notice warns users never to share passwords, OTPs, or financial credentials; ownership is never auto-approved.

### D. Owner Claim Management & Status Workflow
Managed from **Dashboard → Claim Requests on My Lost Reports** ([`dashboard/index.ejs`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/views/dashboard/index.ejs)) and **Claim Detail** ([`claims/detail.ejs`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/views/claims/detail.ejs)) via [`claimWorkflowService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/claimWorkflowService.js):

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> UNDER_REVIEW : Owner / Staff reviews
    PENDING --> MORE_INFO_REQUIRED : Request More Info
    UNDER_REVIEW --> MORE_INFO_REQUIRED : Request More Info
    MORE_INFO_REQUIRED --> UNDER_REVIEW : Claimant responds (/respond)
    PENDING --> ACCEPTED : Accept Claim (Dialog confirm)
    UNDER_REVIEW --> ACCEPTED : Accept Claim (Dialog confirm)
    MORE_INFO_REQUIRED --> ACCEPTED : Accept Claim (Dialog confirm)
    PENDING --> REJECTED : Reject Claim (Reason + Dialog)
    UNDER_REVIEW --> REJECTED : Reject Claim (Reason + Dialog)
    MORE_INFO_REQUIRED --> REJECTED : Reject Claim (Reason + Dialog)
    PENDING --> CANCELLED : Claimant cancels
    UNDER_REVIEW --> CANCELLED : Claimant cancels
    MORE_INFO_REQUIRED --> CANCELLED : Claimant cancels
    ACCEPTED --> COMPLETED : Dual-Party Handover Confirmed ONLY
```

- **Endpoints:**
  - `POST /claims/:id/action` (`review`, `request_more_info`, `accept`, `reject`) — authorized Report Owner or Staff (`super_admin`, `admin`, `moderator`) only.
  - `POST /claims/:id/respond` — Claimant follow-up when `MORE_INFO_REQUIRED` (optional additional evidence upload).
  - `POST /claims/:id/cancel` — Claimant or Staff cancellation for pre-acceptance active claims.
- **Handover & Recovery Separation:**
  - Accepting a claim sets `ACCEPTED` and enables `POST /handover/claim/:claimId`, but **never** marks the claim `COMPLETED` or the Lost Report `RECOVERED`.
  - Only when **both** owner and finder confirm physical handover (`POST /handover/:handoverId/confirm`) inside a database transaction does the system set `handover_records.status = 'completed'`, `claims.claim_status = 'completed'`, `lost_reports.report_status = 'recovered'`, insert `recovery_records`, increment both users' recovery counts, and append the final `claim_status_history` entry.

---

## 4. Security Controls

- **Authentication & RBAC:** `requireAuth` on all direct claim routes; owner/staff ownership checks on every view, management action, handover action, and private file download.
- **Self-Claim Prevention:** Owners attempting `FOUND_BY_CLAIMANT` or `OWNER_CLAIM` on their own Lost Report are blocked (`HTTP 403`) with audit logging (`claim.self_claim_blocked`) and uploaded file cleanup.
- **IDOR Prevention:** `claimWorkflowService.resolveClaimParties()` authoritatively binds each claim to its `lost_report_id` / `found_report_id`, `reportOwnerId`, and `claimantId`. Outsiders receive `HTTP 403` on claim views, actions, handover, and `/files/private/evidence/:id`.
- **Internal Notes Privacy:** Optional `internal_notes` are encrypted with AES-256-GCM (`internal_notes_encrypted`), decrypted strictly for `canReview` (report owner/staff), and never included in claimant HTML, `claim_status_history`, or notifications.
- **Upload Security:** `privateImageUpload` (JPG/PNG/WebP only for `item_photo`) and `privateEvidenceUpload` (JPG/PNG/WebP/PDF for `proof_photo` / `additional_evidence`), max 5 MB, verified magic bytes (`verifyUploadedFiles`), orphan cleanup on validation/CSRF/auth failure (`cleanupUploadedFiles`), served strictly through `/files/private/evidence/:id` with path-traversal protection.
- **CSRF & Rate Limiting:** All mutating forms enforce CSRF tokens (`verifyCsrf`) and per-user rate limits (`claimCreateLimiter` + `claimActionLimiter`).
- **Duplicate & Race Protection:** Same user cannot submit multiple active claims on the same Lost Report (while distinct claimants can submit separate claims for independent review). Handover creation enforces transactional check + `uq_handover_active_claim` UNIQUE constraint against concurrent duplicate submissions.
