# LostFinder Bangladesh — Phase 2 Local AI Test, Benchmark & QA Report

**Verification Date:** 2026-12-27  
**Environment:** Windows 11 x64 (`win32 x64`), Node.js `v24.21.0`, AMPPS MySQL `8.0.46` (`127.0.0.1:3306`, `lostfinder_db`) & SQLite 3 test fallback  
**Host Hardware:** AMD Ryzen 5 7535HS (6 cores / 12 logical threads), **7.21 GB RAM**, CPU-only ONNX Runtime (no external AI APIs)

---

## 1. Automated Test Suite Results (`npm test`)

- **Total Tests Executed:** **64**
- **Passed:** **64**
- **Failed:** **0**
- **Skipped:** **0**
- **Duration:** `11.08 s`
- **Regression Check:** All **49 existing tests** (Phase 1 security hardening, AMPPS MySQL session persistence, email verification, admin user management, RBAC, workflows, SMTP diagnostics) passed untouched alongside **15 new Phase 2 Local AI unit & integration tests**.

### Phase 2 Automated Tests Verified

| Test File | Test Case | Result |
|---|---|---|
| [`tests/unit/local-ai-services.test.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/tests/unit/local-ai-services.test.js) | AI-01: Bengali Unicode NFC normalization & trilingual concept matching (`মোবাইল=phone`, `কালো ব্যাগ`, `হারানো মানিব্যাগ`, `লাল সাইকেল`) | PASS |
| `tests/unit/local-ai-services.test.js` | AI-01: Banglish normalization, language detection & synonym matching | PASS |
| `tests/unit/local-ai-services.test.js` | AI-01: Local ONNX multilingual semantic embeddings separate Bengali/English matches from unrelated items | PASS |
| `tests/unit/local-ai-services.test.js` | Model Manager & Config: Path traversal rejection & graceful fallback when models are missing | PASS |
| `tests/unit/local-ai-services.test.js` | AI-02 Level A: 64-bit DCT pHash detects exact/resized duplicates and separates distinct images | PASS |
| `tests/unit/local-ai-services.test.js` | AI-02 Level B: Local OpenCLIP visual embeddings work offline & handle corrupt images gracefully | PASS |
| `tests/unit/local-ai-services.test.js` | AI-03: Automatic category prediction maps Bengali, Banglish, English to DB category IDs (`userOverrideRequired: true`) | PASS |
| `tests/unit/local-ai-services.test.js` | AI-04: Optional OCR respects disabled default, skips private/ID images (including underscored `my_nid_card.jpg`), and auto-redacts PII when enabled | PASS |
| `tests/unit/local-ai-services.test.js` | AI-05: Unified orchestrator blends signals without double-counting, stays neutral on missing photos, generates safe explanations & deterministic fallback | PASS |
| [`tests/integration/local-ai-engine.test.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/tests/integration/local-ai-engine.test.js) | 1. Admin AI Controls enforce RBAC (`403` for normal users) & reject path traversal (`../../etc/passwd`) | PASS |
| `tests/integration/local-ai-engine.test.js` | 2. Category prediction API (`POST /api/v1/ai/predict-category`) returns real DB category IDs for Bengali input | PASS |
| `tests/integration/local-ai-engine.test.js` | 3. Cross-lingual Bengali Lost Report matches English Found Report with transparent explanation, zero private detail leakage, embedding cache & invalidation on edit | PASS |
| `tests/integration/local-ai-engine.test.js` | 4. Private images excluded from pHash & CLIP; cross-report duplicate public photo detected; report deletion purges all derived AI artifacts | PASS |
| `tests/integration/local-ai-engine.test.js` | 5. Bounded local job queue deduplicates active jobs and retries failures up to `maxAttempts` | PASS |
| `tests/integration/local-ai-engine.test.js` | 6. Disabling Local AI via Admin preserves deterministic matching & report creation completely | PASS |

---

## 2. Real Hardware Performance Benchmarks (`npm run ai:benchmark`)

All numbers below were directly measured on **AMD Ryzen 5 7535HS (CPU-only, 7.21 GB RAM, 100% offline `allowRemoteModels = false`)**:

### A. Multilingual Text Embeddings (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, ONNX `q8`, 384-dim, 129.12 MB)
- **Cold Load + First Inference:** `1,019.30 ms`
- **Average Warm Single-Text Inference:** `~7.55 ms`
- **Process RSS after Text Model Load:** `488.9 MB` (baseline `64.6 MB`)

| Test Pair | Semantic Cosine (ONNX) | Multilingual Lexical | Combined Score | Mode |
|---|---:|---:|---:|---|
| Bengali vs English (same phone, Dhanmondi Lake) | `0.7603` | `0.6847` | `0.7338` | `neural_hybrid` |
| Banglish vs English (same phone, Dhanmondi Lake) | `0.8663` | `1.0000` | `0.9131` | `neural_hybrid` |
| Bengali vs Banglish (brown leather wallet, DU) | `0.8117` | `0.7500` | `0.7901` | `neural_hybrid` |
| Unrelated Pair (Black Samsung phone vs Red bicycle Sylhet) | `0.1368` | `0.0000` | `0.0889` | `neural_hybrid` |

### B. 64-bit DCT Perceptual Hashing (`sharp`, 0 MB external weights)
- **Per-Image Latency (Full-Res Demo JPEG):** `21.54 ms` – `38.62 ms`
- **Exact Identical Image:** Hamming distance `0 / 64`
- **Resized (`320×240`) + Recompressed (`quality=65`) Copy:** Hamming distance `6 / 64` (classified as `near_duplicate`)
- **Distinct Product Photo (Phone vs Powerbank):** Hamming distance `24 / 64` (classified as `distinct`)

### C. OpenCLIP Visual Embeddings (`Xenova/clip-vit-base-patch32` Vision `q8`, 512-dim, 84.99 MB)
- **Cold Load + First Image Inference:** `306.75 ms`
- **Warm Single-Image Inference:** `42.07 ms` – `52.36 ms`
- **Cosine Similarity (Original vs Resized `q65` Copy):** `0.9406`
- **Cosine Similarity (Phone vs Powerbank):** `0.5399`
- **Process RSS after CLIP Load (with Single-Model Eviction Guard):** `609.7 MB` (drops to `456.3 MB` after explicit unload)

### D. Local Tesseract OCR (`eng.traineddata` 3.92 MB + `ben.traineddata` 0.82 MB, Opt-In)
- **Latency on Synthetic Label Image:** `298.61 ms`
- **Output:** `"SAMSUNG GALAXY A54\nCALL [REDACTED_PHONE]"` (`redactedPII = 1` — BD mobile number automatically redacted)

### E. Category Prediction (Bengali Input)
- **Input:** `"আমার লাল সাইকেল হারিয়ে গেছে"` → **Suggested:** `Bicycles` (`confidence = 0.87`) in `2.11 ms`

---

## 3. Live End-to-End Browser QA Results (`http://localhost:3000`, AMPPS MySQL)

Executed with disposable test accounts (`qa.phase2.*@example.test`), all purged afterward (real baseline preserved intact: `15` users, `23` lost reports, `24` found reports, `1` claim):

| # | Live Browser Workflow Verified | Status | Evidence |
|---|---|---|---|
| 1 | Login as QA User A | **PASS** | Redirected to `/dashboard` (`HTTP 200`) |
| 2a | Banglish Smart Report Assistant (`amar lal saikel sylhet e hariyeche`) | **PASS** | Populated `Red Bicycle`, `Bicycles`, `Red`, `Sylhet` via local extractor |
| 2b | Bengali Live Category Suggestion (`কালো স্যামসাং মোবাইল ফোন`) | **PASS** | Displayed `Suggested category: Mobile Phones (মোবাইল ফোন) — 94% match` with `Apply Suggestion` button; did NOT silently overwrite `<select>` |
| 2c | Bengali Lost Report Submission + Photo Upload | **PASS** | Saved `LF-BD-2026-000054`; magic-byte upload guard verified rejecting spoofed extension and accepting valid JPEG |
| 3 | Non-Admin RBAC on `/admin/ai` | **PASS** | Regular user received `HTTP 403 — Access Denied` |
| 4–5 | English Found Report + Duplicate Public Photo + Private Secret (`PRIVATE_QA_SECRET_XYZ_999`) | **PASS** | Saved `LF-BD-2026-000055`, immediately flagged 1 potential match |
| 6 | Cross-Lingual Match Detail (`/matches/7`) + Dark/Light Mode | **PASS** | `91.39%` (`Local Neural Multimodal`, `Multilingual Text: 83%`, `Visual Similarity: 100%`, `Hamming 0/64`), transparent explanation shown, `PRIVATE_QA_SECRET_XYZ_999` confirmed absent from text & HTML, Dark & Light Mode clean |
| 7–8 | Admin Local AI Controls (`/admin/ai`) | **PASS** | `Offline-Only Runtime` badge, all 5 local models with live run counts/latencies (MiniLM 28 runs @ `8.84 ms`, CLIP 2 runs @ `63.16 ms`, pHash 2 runs @ `32.15 ms`, OCR disabled by default), toggle OFF/ON persistence verified, `Refresh Health` passed |

---

## 4. Requirement Implementation Status Matrix

| Requirement | Status | Notes |
|---|---|---|
| **100% Local Privacy-Preserving Execution (No Cloud AI / No Redis)** | **Implemented and verified** | Zero external AI API calls; `allowRemoteModels = false` at runtime |
| **AI-01: Multilingual Text Matching (Bengali, English, Banglish)** | **Implemented and verified** | Real local ONNX `paraphrase-multilingual-MiniLM-L12-v2` + NFC/`\p{M}` normalization + trilingual dictionary + DB caching & edit invalidation |
| **AI-02 Level A: 64-bit DCT Perceptual Hashing (pHash)** | **Implemented and verified** | Local Sharp 2D-DCT pHash, Hamming distance, cross-report duplicate detection, private image exclusion |
| **AI-02 Level B: Local Visual Semantic Embeddings (OpenCLIP)** | **Implemented and verified** | Local ONNX `clip-vit-base-patch32` vision encoder, cosine similarity, corrupt-image & missing-model fallback |
| **AI-03: Automatic Category Prediction** | **Implemented and verified** | Live suggestion chip on Lost & Found forms mapped to DB categories; explicit user apply required |
| **AI-04: Optional Privacy-Safe Local OCR** | **Implemented and verified** | Local Tesseract.js + offline `eng`/`ben` tessdata; disabled by default; private/ID filename gate; automatic PII redaction; deleted on report delete |
| **AI-05 & AI-06: Unified Matching Orchestrator & Bounded Local Queue** | **Implemented and verified** | Anti-double-counting weights, contradiction penalties, neutral missing fields, transparent public explanations, DB-backed deduplicated queue |
| **Admin AI Controls & RBAC** | **Implemented and verified** | `/admin/ai` toggles, safe path validation, health metrics, rebuild embeddings, clear derived caches, audit logging |
| **Database Migration 006 (MySQL + SQLite)** | **Implemented and verified** | Applied on AMPPS MySQL 8.0.46 and verified on SQLite 3 test fallback |

---

## 5. Known Limitations & Operational Notes

1. **Multi-Angle Visual Matching Precision:** `clip-vit-base-patch32` (quantized `q8`) provides strong category/appearance similarity on CPU (`~45 ms/image`), but like all general CLIP models it cannot distinguish two identical factory-new smartphones of the same model; human ownership verification remains mandatory.
2. **OCR Accuracy on Handwritten / Low-Light Photos:** Local `tessdata_fast` works well on clean printed labels and typed tags (`~300 ms`), whereas blurry, curved, or handwritten Bengali/English photos will have lower recognition confidence. OCR remains opt-in and non-blocking.
3. **Host Memory Footprint:** On machines with `<= 10 GB` RAM, switching between MiniLM text inference and CLIP image inference triggers automatic single-model eviction (`~300–1,000 ms` reload penalty on switch) to stay safely within RAM limits.
4. **Demo Image Extensions:** During live browser QA, we observed that some pre-existing AI-generated demo files under `src/public/uploads/public/demo/` carry a `.jpg` extension while having non-JPEG bytes (e.g., PNG/WebP). The app's upload magic-byte guard correctly rejects mismatched file types on new user uploads; re-encoding or normalizing existing demo file extensions is optional and outside Phase 2 scope.
