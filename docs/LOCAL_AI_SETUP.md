# LostFinder Bangladesh — Local AI Matching Engine Setup Guide

This guide explains how to install, configure, verify, and operate the **100% local, privacy-preserving AI Matching & Intelligence Engine** on Windows (including AMPPS MySQL) and Linux.

- **Zero paid AI APIs** (no OpenAI, Gemini, or Claude keys required or used).
- **Zero external data uploads** — report text and item photos never leave the host machine.
- **Offline inference** — once local model files are downloaded into `storage/ai-models/`, runtime execution enforces `allowRemoteModels = false`.
- **Safe degradation** — the core LostFinder Bangladesh application works completely even if local models are not installed or AI is disabled in Admin settings.

---

## 1. Prerequisites & Recommended Hardware

| Resource | Minimum (Deterministic + pHash) | Recommended (Full Local Neural AI) |
|---|---|---|
| **Node.js** | `>= 20.0.0` (verified on `v24.21.0`) | `>= 20.0.0` |
| **Database** | AMPPS MySQL 8.0+ (or SQLite for tests) | AMPPS MySQL 8.0+ |
| **RAM** | 2 GB | 7–8 GB+ (single-model RAM guard activates automatically on hosts `<= 10 GB` RAM) |
| **Disk Space** | ~50 MB (Node packages) | ~260 MB (`storage/ai-models/` quantized ONNX + Tesseract tessdata) |
| **GPU** | Not required (CPU-only ONNX Runtime) | Optional (CPU-only verified on AMD Ryzen 5 7535HS) |

---

## 2. Install Dependencies & Apply Migration 006

From `lostfinder-bangladesh/`:

```bash
npm install
npm run migrate
```

Migration `006_local_ai_engine.sql` safely creates the additive local AI tables (`report_ai_embeddings`, `report_image_hashes`, `report_ai_attributes`, `ai_model_registry`, `ai_processing_jobs`), extends `matches` with `visual_score`, `explanation_text`, and `matching_engine_mode`, and seeds default `ai_*` platform settings without modifying any existing user, report, or claim data.

---

## 3. Download Compact Local Models (Manual One-Time Step)

**Models are NEVER downloaded automatically when starting the web server.**

Run the explicit CLI script once when internet access is available:

```bash
# Download all recommended compact local assets (~219 MB total):
npm run ai:download-models

# Or install selectively:
node scripts/ai/download-models.js --text       # Multilingual text embeddings (~129 MB)
node scripts/ai/download-models.js --image      # OpenCLIP vision encoder only (~85 MB)
node scripts/ai/download-models.js --ocr        # Tesseract eng (~3.9 MB) + ben (~0.8 MB)
```

### Downloaded Local Assets (`storage/ai-models/`, excluded from Git)

| Model Key | Asset | License | Disk Size | Purpose |
|---|---|---|---:|---|
| `text_embedding` | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (`dtype=q8`, 384-dim) | Apache-2.0 | 129.12 MB | Local CPU multilingual semantic embeddings (Bengali, English, enriched Banglish) |
| `image_embedding` | `Xenova/clip-vit-base-patch32` vision encoder (`dtype=q8`, 512-dim) | MIT | 84.99 MB | Local CPU visual semantic embeddings for eligible public item photos |
| `ocr_eng` | `tessdata/eng.traineddata` (`tessdata_fast`) | Apache-2.0 | 3.92 MB | Optional local English OCR (disabled by default) |
| `ocr_ben` | `tessdata/ben.traineddata` (`tessdata_fast`) | Apache-2.0 | 0.82 MB | Optional local Bengali OCR (disabled by default) |
| `phash_dct` | Built-in 64-bit DCT pHash via `sharp` | MIT | 0 MB | Always-available deterministic perceptual hashing |

---

## 4. Environment Configuration (`.env`)

All local AI variables are optional and have safe defaults in [`src/config/ai.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/config/ai.js):

```env
LOCAL_AI_ENABLED=true
LOCAL_AI_SEMANTIC_TEXT_ENABLED=true
LOCAL_AI_IMAGE_SIMILARITY_ENABLED=true
LOCAL_AI_VISUAL_EMBEDDING_ENABLED=true
LOCAL_AI_OCR_ENABLED=false
LOCAL_AI_OCR_ALLOW_BENGALI=false
LOCAL_AI_MODELS_DIR=./storage/ai-models
LOCAL_AI_TEXT_MODEL=Xenova/paraphrase-multilingual-MiniLM-L12-v2
LOCAL_AI_IMAGE_MODEL=Xenova/clip-vit-base-patch32
LOCAL_AI_OCR_LANG_PATH=tessdata
LOCAL_AI_TIMEOUT_MS=25000
LOCAL_AI_MAX_QUEUE_DEPTH=100
```

> **Path Security:** Every model subpath must resolve strictly inside `LOCAL_AI_MODELS_DIR` (which itself must stay inside the project root). Path traversal (`..`), absolute paths, and drive prefixes are rejected both at config load time and in Admin settings.

---

## 5. Verifying Offline Inference & Running Benchmarks

1. Run the full automated test suite (runs against both SQLite and AMPPS MySQL):
   ```bash
   npm test
   ```
2. Run real hardware benchmarks on your machine:
   ```bash
   npm run ai:benchmark
   ```
3. Start the application and inspect **Admin → Local AI Engine** (`/admin/ai`):
   ```bash
   npm start
   ```
   Confirm the **Offline-Only Runtime** badge, model availability status (`ready`), and memory usage.

---

## 6. Disabling Local AI or Clearing Derived Caches

- **Via Admin UI (`/admin/ai`):** Toggle **Enable Local AI Engine** off and click **Save Local AI Settings**. Loaded ONNX models are immediately unloaded from RAM, and all report creation and matching seamlessly use the original 9-attribute deterministic engine.
- **Clearing Derived Caches:** Click **Clear Derived AI Caches** in `/admin/ai` to wipe `report_ai_embeddings`, `report_image_hashes`, and `report_ai_attributes` without affecting any real users, reports, matches, claims, or messages.
- **Rebuilding Embeddings:** Click **Rebuild Missing Embeddings (Queued)** in `/admin/ai` to populate embeddings and pHashes for existing active reports in bounded background batches.
