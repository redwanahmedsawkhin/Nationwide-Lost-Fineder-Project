# LostFinder Bangladesh — Strict Offline Verification Report

**Verification Date:** 2026-12-28  
**Verification Script:** [`scripts/ai/verify-offline.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/scripts/ai/verify-offline.js)  
**Host:** Windows 11 x64, Node.js `v24.21.0`, AMD Ryzen 5 7535HS (12 threads, 7.21 GB RAM), CPU-only ONNX Runtime

---

## 1. Test Methodology (Strict Egress Block)

Before loading any application modules or AI models, `scripts/ai/verify-offline.js` wraps `globalThis.fetch`, `http.request`, `https.request`, and `net.Socket.prototype.connect` to **reject and record any outbound connection to any non-loopback host** (anything other than `127.0.0.1`, `localhost`, or `::1`).

---

## 2. Actual Executed Offline Test Results

Command executed: `node scripts/ai/verify-offline.js`

| # | Offline Capability Tested | Observed Result | External Network Calls |
|---|---|---|---|
| **1** | **Multilingual Text Matching (Bangla ↔ English)** | `score = 0.8097` (`semantic = 0.7788`, `mode = neural_hybrid`, local ONNX MiniLM-L12-v2 `q8`) | **0** |
| **2** | **Multilingual Text Matching (Banglish ↔ English)** | `score = 0.8495` (`semantic = 0.7954`, `mode = neural_hybrid`) | **0** |
| **3** | **Image Matching (64-bit DCT pHash + OpenCLIP ViT-B/32)** | `pHash(same) = 0/64`, `pHash(two different backpack angles) = 22/64`, **`OpenCLIP(two angles) = 0.8277`** (512-dim local ONNX) | **0** |
| **4** | **Lost + Found Creation, Automatic Matching & Persistent In-App Notifications** | `matchId = 1`, `score = 92.82%` (`strong_match`, `mode = local_neural_text`), `2` persistent in-app notifications created (both parties) | **0** |
| **5** | **Direct Claim (`FOUND_BY_CLAIMANT`) → Accept → Safe Handover → Dual Confirmation → `RECOVERED`** | `claim_status = completed`, `lost_report = recovered`, `handoverRef = HND-2026-LM64912564` | **0** |
| **Total** | **External Network Attempts Detected/Blocked** | **`0` external network attempts (`OFFLINE VERIFICATION PASSED`)** | **0** |

---

## 3. Honest Offline vs. External Connectivity Matrix

We do **not** claim 100% browser-UI offline independence where external resources remain in use. Below is the exact breakdown:

| Component | Works Fully Offline? | Notes |
|---|---|---|
| **Express App, Auth, Sessions, MySQL/SQLite DB** | **Yes (100% Offline)** | Runs on `127.0.0.1` / `localhost` |
| **Local AI Text Embeddings (`MiniLM-L12-v2` ONNX)** | **Yes (100% Offline after setup)** | Requires one-time `npm run ai:download-models` (`129.12 MB`) |
| **Local AI Visual Embeddings (`CLIP ViT-B/32` ONNX)** | **Yes (100% Offline after setup)** | Requires one-time `npm run ai:download-models` (`84.99 MB`) |
| **64-bit DCT Perceptual Hashing (`sharp`)** | **Yes (100% Offline)** | Built-in; zero download required |
| **Local Tesseract OCR (`eng` + `ben`)** | **Yes (100% Offline after setup)** | Requires one-time `npm run ai:download-models` (`4.74 MB`) |
| **Automatic Matching, Direct Claims, Handover, In-App & Socket.IO Notifications, Demo Item Photos** | **Yes (100% Offline)** | All assets stored in `src/public/uploads/public/demo/` |
| **Interactive Map Tiles (OpenStreetMap + Leaflet CDN)** | **No — Requires Internet** | Map picker & approximate map fetch tiles from `tile.openstreetmap.org`; forms & reports still submit normally without maps |
| **Frontend CDN Stylesheets/Fonts (Bootstrap 5, Bootstrap Icons, Google Fonts)** | **Browser-Cache Dependent** | Loaded via CDN links in `header.ejs`; if completely offline with empty browser cache, semantic HTML/CSS remains functional with system font fallback |
| **External SMTP Email Delivery (Gmail/SMTP)** | **No — Requires Internet** | External email delivery requires SMTP connectivity; in-app notifications & local dev fallback continue working offline without crashing |
| **Initial One-Time Model Download (`npm run ai:download-models`)** | **No — One-Time Setup Requires Internet** | Models are never auto-downloaded at runtime (`allowRemoteModels = false`) |
