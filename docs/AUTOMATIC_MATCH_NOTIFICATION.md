# LostFinder Bangladesh — Automatic AI Matching & Notification System

This document details how LostFinder Bangladesh automatically cross-matches Lost and Found reports, classifies match strength, notifies both parties via persistent in-app + live Socket.IO notifications, and prevents duplicate alert spam.

---

## 1. Automatic Matching Triggers

Matching runs automatically without requiring users to search manually:

1. **New Lost Report created** (`lostController.createLostReport`) → evaluates against bounded eligible Found Reports + enqueues background visual/OCR indexing if public photos were uploaded.
2. **New Found Report created** (`foundController.createFoundReport`) → evaluates against bounded eligible Lost Reports + enqueues background visual/OCR indexing if public photos were uploaded.
3. **Relevant Report information updated** (`lostController.updateLostReport`, `foundController.updateFoundReport`) → invalidates stale embeddings via SHA-256 `content_hash` and re-evaluates candidate pairs.
4. **Public item image added or changed** → background `process_report` job indexes pHash + OpenCLIP visual embeddings and refreshes match scores.
5. **Direct Claim submitted** (`claimController.createDirectFoundClaim`, `createDirectOwnerClaim`) → enqueues a non-blocking deduplicated `process_report` check on the linked Lost Report.
6. **Admin deliberate reprocessing** (`POST /admin/ai/reprocess-matches`, RBAC-protected `requireAdmin`) → runs `matchingService.reprocessAllActiveMatches()` across bounded active reports with automatic duplicate notification suppression.

---

## 2. Configurable Match Classification Thresholds

Stored in `platform_settings` (seeded by Migration `008_match_notifications_and_demo.sql`):

| Score Range | `match_classification` | Label | Auto-Notify? |
|---:|---|---|---|
| **90–100** | `strong_match` | Strong Match | Yes (both parties) |
| **75–89** | `possible_match` | Possible Match | Yes (both parties) |
| **50–74** | `low_confidence` | Low-Confidence Suggestion | Yes (both parties) |
| **Below 50** | `below_threshold` | Below Threshold | **No** (stored only if `>= 40`, never spams users) |

> **Important Calibration Disclaimer:** These are configurable engineering thresholds, not statistically calibrated probabilities. Match suggestions never auto-approve claims or prove ownership.

---

## 3. Deduplicated Persistent Notifications

Implemented in [`src/services/matchingService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/matchingService.js) and [`src/services/notificationService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/notificationService.js):

- **Dual-Party Delivery:** Qualifying matches (`match_score >= match_notify_min_score`) insert persistent `notifications` rows (`type = 'possible_match'`) for **both** the Lost Report owner and Found Report owner and emit live `notification:new` events over Socket.IO (`user:<id>` room).
- **Notification Content:** Includes match classification (`Strong Match` / `Possible Match` / `Low-Confidence Suggestion`), rounded score, Case IDs, top matched public signals, ownership-verification reminder, and a direct link to `/matches/:id`.
- **Duplicate Prevention (`last_notified_hash`):**
  - `matches` stores `notified_at`, `notified_score`, and `last_notified_hash` (SHA-256 of both reports' public fields + `match_classification`).
  - Re-running matching on unchanged reports skips notification insertion (`alreadyNotifiedUnchanged = true`).
  - Editing either report's relevant attributes changes the hash and allows fresh notification if the match changes.
- **Persistence:** Stored in MySQL/SQLite `notifications` table — persists across logout, login, and server restarts.
- **Demo Safety:** `notificationService.createNotification` skips external SMTP emails for all demo accounts (`users.is_demo = 1` or `.local`/`.test` domains).

---

## 4. Match Suggestions Dashboard & Privacy

- Users view all their matches at `/matches` with classification filter pills (**Strong Match 90–100%**, **Possible Match 75–89%**, **Low-Confidence 50–74%**), text/visual AI badges, plain-language explanations, direct links to Lost and Found reports, and current Claim status badges when applicable.
- Private finder details, encrypted serial/IMEI numbers, private verification answers, and private images are strictly excluded from match calculations, explanations, and notifications.
