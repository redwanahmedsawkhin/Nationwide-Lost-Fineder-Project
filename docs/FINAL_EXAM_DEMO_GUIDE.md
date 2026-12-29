# LostFinder Bangladesh — University Software Engineering Lab Final Examination Demo Guide

This step-by-step guide prepares you to run a smooth, realistic, repeatable live demonstration of **LostFinder Bangladesh** using 100% local AI, AMPPS MySQL, Automatic Match Notifications, Direct Claims, Ownership Verification, and Dual-Party Safe Handover.

---

## 1. Prerequisites & Startup

1. Ensure **AMPPS MySQL** is running (`127.0.0.1:3306`, database `lostfinder_db`).
2. Confirm local AI models are installed once in `storage/ai-models/` (already installed; to reinstall on a fresh computer, run `npm run ai:download-models`).
3. Ensure `.env` has `NODE_ENV=development` (demo mode is enabled locally and automatically forbidden in `NODE_ENV=production`).
4. Seed (or refresh) the Final Examination Demo Dataset:
   ```bash
   cd lostfinder-bangladesh
   npm run migrate
   npm run demo:seed
   npm run demo:status
   ```
5. Start the application:
   ```bash
   npm start
   ```
6. Open `http://localhost:3000` (and log in at `http://localhost:3000/auth/login`).

---

## 2. Demo User Accounts & Login Access (Local Examination Only)

- **Login URL:** `http://localhost:3000/auth/login`
- **Admin Scenario Overview URL (Admin-only, non-production):** `http://localhost:3000/demo`
- **Seed Command:** `npm run demo:seed`
- **Status Command:** `npm run demo:status`
- **Safe Reset Command:** `npm run demo:reset`

| Role | Email | Password |
|---|---|---|
| Demo Admin | `admin@demo.lostfinder.local` | `DemoExam#2026!` |
| Demo Moderator | `moderator@demo.lostfinder.local` | `DemoExam#2026!` |
| Lost Owner A | `owner.a@demo.lostfinder.local` | `DemoExam#2026!` |
| Lost Owner B | `owner.b@demo.lostfinder.local` | `DemoExam#2026!` |
| Found Reporter A | `finder.a@demo.lostfinder.local` | `DemoExam#2026!` |
| Found Reporter B | `finder.b@demo.lostfinder.local` | `DemoExam#2026!` |
| Demo Claimant | `claimant@demo.lostfinder.local` | `DemoExam#2026!` |

> **Security Isolation Notice:**
> - All 7 demo accounts use `@demo.lostfinder.local` with `is_demo = 1`, bcrypt password hashes, and demo-only email verification seeded strictly in non-production environments.
> - In `NODE_ENV=production`, demo account login is explicitly rejected (`403`), any existing demo session is invalidated, `/demo` returns `404`, and `demo:seed` / `demo:reset` throw a fatal error.
> - Production email verification is never bypassed for real user registrations.
> - You may override the local demo password via the optional `DEMO_USER_PASSWORD` environment variable before running `npm run demo:reset` and `npm run demo:seed`.

### Role-to-Workflow Guide

- **Demo Admin (`admin@demo.lostfinder.local`):** `/admin`, `/admin/ai` (AI Insights & Reprocess), `/admin/users`, `/admin/audit-logs`, RBAC management.
- **Demo Moderator (`moderator@demo.lostfinder.local`):** `/admin` overview, `/admin/claims` moderation (restricted from admin-only `/admin/ai` and `/admin/settings`).
- **Lost Owner A (`owner.a@demo.lostfinder.local`, Tanvir Ahmed):** Scenarios A (Bangla Samsung `LF-BD-2026-900001`), B (Bangla Wallet `LF-BD-2026-900003`), E (Brown Leather Backpack `LF-BD-2026-900009`), G (Direct Claim `CLM-2026-900001` on `LF-BD-2026-900013`).
- **Lost Owner B (`owner.b@demo.lostfinder.local`, Nusrat Jahan):** Scenarios C (Blue Backpack `LF-BD-2026-900005`), D (Silver HP Laptop `LF-BD-2026-900007`), F (Casio Duplicate Photo `LF-BD-2026-900011`), H (Owner Claim `CLM-2026-900002` on `LF-BD-2026-900014`).
- **Found Reporter A (`finder.a@demo.lostfinder.local`, Mahmudul Hasan):** Scenarios A (`LF-BD-2026-900002`), C (`LF-BD-2026-900006`), E (`LF-BD-2026-900010`), Live Found Submission.
- **Found Reporter B (`finder.b@demo.lostfinder.local`, Farzana Akter):** Scenarios B (`LF-BD-2026-900004`), D (`LF-BD-2026-900008`), F (`LF-BD-2026-900012`).
- **Demo Claimant (`claimant@demo.lostfinder.local`, Sajid Rahman):** Scenarios G (`CLM-2026-900001`) & H (`CLM-2026-900002`) Direct Claims.

---

## 3. Setting Up Two Browser Sessions for Live Demo

To demonstrate live cross-user notifications, messaging, Direct Claims, and dual-party handover without logging in and out repeatedly:
- **Browser Window 1 (Normal Window):** Log in as **Demo Lost Owner A** (`owner.a@demo.lostfinder.local`).
- **Browser Window 2 (Incognito / Private Window):** Log in as **Demo Found Reporter A** (`finder.a@demo.lostfinder.local`) or **Demo Claimant** (`claimant@demo.lostfinder.local`).

---

## 4. Recommended 12-Step Live Examination Script

1. **Open the Homepage (`http://localhost:3000`):** The application presents as a genuine production-style LostFinder Bangladesh platform with zero visible demo badges, ribbons, or watermarks.
2. **Login as Lost Owner A (Window 1 — `owner.a@demo.lostfinder.local`):** Open Lost Report **`LF-BD-2026-900001`** (`কালো Samsung Galaxy S24 ফোন`, Dhanmondi). Point out the Bangla description, authentic photo, and privacy isolation.
3. **Show AI Match Suggestions (`/matches`):** Show classification filter pills (**Strong Match**, **Possible Match**, **Low-Confidence**) and open:
   - **Scenario A** (`LF-BD-2026-900001` ↔ `LF-BD-2026-900002`, Bangla ↔ Banglish): ~89% score, 84% multilingual semantic text similarity.
   - **Scenario B** (`LF-BD-2026-900003` ↔ `LF-BD-2026-900004`, Bangla ↔ English wallet): ~86% score.
   - **Scenario E** (`LF-BD-2026-900009` ↔ `LF-BD-2026-900010`, two different photographs of the same brown leather backpack): **~78% OpenCLIP visual similarity** (`clip_visual`) + ~79% text similarity!
   - **Scenario F** (`LF-BD-2026-900011` ↔ `LF-BD-2026-900012`, Casio watch): **100% visual duplicate pHash** (`Hamming 0/64`), clearly noted as a duplicate-photo signal rather than proof of ownership.
4. **Live Automatic Matching Demo (Window 2 — Found Reporter A):** Navigate to `/items/found/new`. Type a matching Found Report for Owner A's **Red Bicycle in Rajshahi** (`LF-BD-2026-900015`): e.g. `"Red Duranta bicycle with white frame stripe found near Rajshahi University gate"`. Point out the live **Category Suggestion** chip (`Bicycles`) with explicit `Apply Suggestion` button (never silently changes dropdown). Submit!
5. **Show Live Notification (Window 1 — Lost Owner A):** Watch the notification bell badge increment immediately via Socket.IO; open `/notifications` to show the persistent match alert with score, classification, matched reasons, and link to `/matches/:id`.
6. **Inspect AI Explanation:** Open the newly created Match Analysis page — highlight the plain-language explanation, component breakdown table, and ownership verification disclaimer.
7. **Demonstrate Direct Claim — "I Found This Item" (Window 2 — Claimant `claimant@demo.lostfinder.local`):** Open any active Lost Report (e.g. `LF-BD-2026-900015` or preloaded Scenario G `CLM-2026-900001` on `LF-BD-2026-900013`). Show the two distinct buttons (**"I Found This Item"** and **"This Item Belongs to Me"**) — no full Found Report required! Show that selecting **No** for physical possession displays a clear warning and blocks misleading submission.
8. **Demonstrate Direct Ownership Claim — "This Item Belongs to Me":** Show Scenario H (`CLM-2026-900002` on `LF-BD-2026-900014`) with encrypted private identifying feature.
9. **Owner Claim Review & More-Info / Reject / Accept (Window 1 — Lost Owner A):** Open `/dashboard` → **Claim Requests on My Lost Reports**. Show `CLM-2026-900001` with claimant verification badges, submitted details, and private photo thumbnail. Click **Request More Info** (native `<dialog>`) or **Accept Claim** (confirmation `<dialog>`). Emphasize that **Accepting does NOT mark the item as recovered**.
10. **Coordinate Safe Handover:** Inside `/claims/:id`, schedule a **Safe Handover** (encrypted public venue e.g. `Dhanmondi Police Helpdesk`) and confirm from **Window 1 (Owner)** → status becomes **Partially Confirmed**.
11. **Dual-Party Completion (Window 2 — Claimant):** Open `/claims/:id` in Window 2 and click **Confirm Physical Handover Completed** → Handover becomes **Completed**, Claim becomes **Completed**, Recovery Record (`REC-...`) is generated, and the Lost Report transitions to **Recovered**!
12. **Show Admin AI Insights & Deduplication (`/admin/ai` as `admin@demo.lostfinder.local`):** Display real DB match counts, model health, latencies, RAM usage, and click **Reprocess Active Matches** twice to demonstrate **0 duplicate notifications** on unchanged pairs!

---

## 5. Safe Reset Between Practice Runs

Resetting removes **only** internal demo records (`@demo.lostfinder.local` and `LF-BD-2026-900%` with `is_demo = 1`) and leaves all real users, real reports, real claims, and real uploads 100% untouched:

```bash
npm run demo:reset
npm run demo:seed
```
