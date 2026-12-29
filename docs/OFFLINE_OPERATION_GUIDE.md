# Offline Operation Guide

## What Works 100% Offline (Verified with Outbound Network Blocked)
Once Node dependencies and the local ONNX models (`storage/ai-models/`) have been installed on the machine, the following operate with **zero internet access**:
1. **Authentication & RBAC:** Registration, login, session persistence (AMPPS MySQL), role checks, CSRF, and rate limiting.
2. **Lost & Found Reporting:** Creating, editing, searching, filtering, archiving, and reactivating reports across all 8 Divisions and 64 Districts of Bangladesh.
3. **Local Image Processing (`sharp`):** Magic-byte validation, EXIF/GPS metadata stripping, resizing (`<= 1600px`), compression, and thumbnail generation.
4. **Local AI Inference (ONNX CPU + pHash):**
   - Multilingual text embeddings (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`)
   - Visual image embeddings (`Xenova/clip-vit-base-patch32`)
   - 64-bit DCT perceptual hashing (duplicate image detection)
   - Automatic category suggestion and deterministic fallback matching
5. **Automatic Matching, Watchlist & Notifications:** Real-time local Socket.IO alerts and persistent MySQL notifications.
6. **Direct Claims, Secure Chat, Handover & Recovery:** Complete workflow from claim submission to dual-party confirmation and contribution scoring.
7. **PDF, CSV & QR Generation:** Local `pdfkit` PDFs (with local Bengali Unicode font support), formula-safe CSV exports, QR code SVG/posters, claim receipts, and recovery certificates.
8. **Encrypted MySQL Backups:** Local `mysqldump` + gzip + AES-256-GCM encryption + SHA-256 verification.

## Features That Genuinely Require Internet (Honest Disclosure)
1. **Live OpenStreetMap Map Tiles (Leaflet):** Interactive map tiles come from `*.tile.openstreetmap.org`. When offline, LostFinder displays a graceful **Offline Map Fallback** showing the saved Bangladesh Division, District, Upazila, approximate location, and privacy-fuzzed coordinates while clearly stating live tiles are unavailable offline.
2. **External SMTP Email Delivery (e.g. Gmail):** Sending real emails to external inboxes requires internet and configured SMTP credentials. When offline or unconfigured in local development, emails are never falsely reported as delivered and are recorded in the **Local Development Email Outbox** (`/admin/settings`).
3. **CDN Assets (Bootstrap / Bootstrap Icons / Chart.js / Leaflet / Google Fonts):** Cached by the browser when previously visited online; core server logic and local CSS/JS (`/css/main.css`, `/js/main.js`, `/js/drafts.js`) are served locally from `src/public/`.

## Running the Strict Offline Verification Script
```bash
node scripts/ai/verify-offline.js
```
This script monkey-patches `global.fetch`, `http.request`, `https.request`, and `net.Socket.prototype.connect` to reject all non-loopback network traffic and verifies end-to-end local AI, matching, notifications, direct claims, and handover completion with `0` external network calls.
