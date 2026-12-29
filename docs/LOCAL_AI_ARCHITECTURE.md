# LostFinder Bangladesh — Local AI Matching & Intelligence Architecture

## 1. Design Principles & Non-Negotiable Guarantees

1. **100% Local Execution:** All neural inference, perceptual hashing, OCR, and multilingual normalization run in-process on Node.js (`onnxruntime-node` via `@huggingface/transformers`, `sharp`, and `tesseract.js` WASM). Zero external AI endpoints, zero Redis, zero cloud vector databases.
2. **Strict Offline Runtime:** [`modelManager.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/modelManager.js) sets `env.allowRemoteModels = false` and `local_files_only: true` on every model load. Missing models degrade gracefully to deterministic algorithms without throwing.
3. **Human Ownership Verification Always Required:** AI match scores and explanations are strictly assistive suggestions. They are never labeled as probabilities and never auto-approve claims or confirm ownership.
4. **Strict Privacy Isolation:**
   - Only **public** report attributes and **eligible non-sensitive public item photos** (`storage_zone = 'public' AND is_sensitive = 0`) are processed.
   - `private_item_details`, `verification_questions` answers, `ownership_evidence`, and `storage_zone = 'private'` images are **never** embedded, hashed, OCR-scanned, or included in match explanations.
   - Optional OCR is disabled by default (`ai_ocr_enabled = false`), skips sensitive document filenames (`nid`, `passport`, `license`, `receipt`, etc.), auto-redacts BD phone numbers, emails, and 10–17 digit ID/IMEI numbers before storage, encrypts stored OCR text with AES-256-GCM, and purges derived AI records when a report is deleted.

---

## 2. Honest Component Classification (ML Inference vs. Deterministic Algorithms)

| Capability | Module | Implementation Type | Offline Runtime Behavior |
|---|---|---|---|
| **AI-01 Multilingual Text Normalization & Synonyms** | [`textMatchingService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/textMatchingService.js) | **Deterministic Algorithm** | Unicode NFC + `\p{L}\p{M}` preservation (retains Bengali matras/hasanta), language detection (`bengali`/`english`/`banglish`/`mixed`), trilingual concept dictionary & Banglish gloss enrichment |
| **AI-01 Multilingual Semantic Embeddings** | [`textMatchingService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/textMatchingService.js) | **Real Local ML Neural Inference** | `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (ONNX `q8`, 384-dim, mean-pooled L2-normalized vectors, cosine similarity, DB-cached by SHA-256 `content_hash`) |
| **AI-02 Level A Perceptual Image Hashing** | [`imageHashService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/imageHashService.js) | **Deterministic Algorithm** | `sharp` 32×32 grayscale resize → separable 2D DCT-II → 8×8 low-frequency AC mean threshold → 64-bit hex hash + bitwise Hamming distance (0–64) + cross-report duplicate detection |
| **AI-02 Level B Visual Semantic Similarity** | [`imageMatchingService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/imageMatchingService.js) | **Real Local ML Neural Inference** | `Xenova/clip-vit-base-patch32` Vision Encoder (`CLIPVisionModelWithProjection`, ONNX `q8`, 512-dim L2-normalized vectors, cosine similarity, DB-cached by file SHA-256) |
| **AI-03 Category Prediction** | [`categoryPredictionService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/categoryPredictionService.js) | **Hybrid (Deterministic + Optional Neural)** | Scores existing DB `categories` via trilingual concepts, keywords, brand cues, and optional MiniLM cosine against category prototypes; always returns `userOverrideRequired: true` |
| **AI-04 Optional Local OCR** | [`ocrService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/ocrService.js) | **Local OCR Engine (Tesseract WASM)** | Offline `tessdata_fast` (`eng`, optional `ben`), opt-in only, private/ID exclusion gate, automatic PII redaction |
| **AI-05 & AI-06 Unified Orchestrator & Queue** | [`aiMatchingOrchestrator.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/aiMatchingOrchestrator.js), [`jobQueueService.js`](file:///c:/Users/REDWAN%20AHMED%20SAWKHIN/Desktop/Lost%20FInder%20Project/lostfinder-bangladesh/src/services/ai/jobQueueService.js) | **Orchestration & Calibrated Scoring** | Blends deterministic, neural text, pHash, and CLIP visual signals without double-counting; generates plain-language explanations; bounded in-process DB-backed job queue (`concurrency = 1`) |

---

## 3. System Flow

```mermaid
flowchart TD
    A["Lost / Found Report Created or Edited"] --> B["Save Public Report + Encrypted Private Details"]
    B --> C{"ai_local_enabled?"}
    C -- "No" --> D["Pure 9-Attribute Deterministic Engine"]
    C -- "Yes" --> E["Index Public Text Attributes, MiniLM Embedding & Public Image pHash"]
    E --> F["Bounded Candidate Selection (Date Window + District Priority + Limit 200)"]
    F --> G["Batch Preload Cached Text Vectors, pHashes & CLIP Vectors (Zero N+1)"]
    G --> H["Unified Matching Orchestrator (No Double-Counting + Contradiction Penalties)"]
    H --> I["Upsert Match + Transparent Public Explanation"]
    B -- "If Public Photos Uploaded" --> J["Bounded Local Job Queue (ai_processing_jobs, concurrency=1)"]
    J --> K["Index Local OpenCLIP Visual Embeddings + Opt-In OCR (Public Non-Sensitive Only)"]
    K --> H
```

---

## 4. Memory Safety & Concurrency Control (7–8 GB RAM Hosts)

- **Single-Flight Mutex (`modelManager.withModelLock`):** All ONNX model loads, inferences, and unloads serialize through a promise mutex (`maxConcurrentInferences = 1`). This guarantees an ONNX session is never disposed while another inference is mid-flight.
- **Single-Model Memory Guard:** On hosts with `<= 10 GB` total RAM (such as the 7.21 GB development laptop), loading the CLIP vision model cleanly evicts the idle MiniLM text model (and vice versa), keeping resident RSS around ~360–610 MB rather than stacking multiple models simultaneously.
- **Bounded Queue (`jobQueueService.js`):** Deduplicates active jobs by `job_key`, caps queue depth (`maxQueueDepth = 100`), enforces per-job timeouts, retries up to `max_attempts = 3`, and drains cleanly on `SIGINT`/`SIGTERM`.

---

## 5. Unified Scoring & Anti-Double-Counting Design

Instead of stacking raw description overlap on top of semantic similarity, both feed a single `text_understanding` weight (`20%`: 65% local neural cosine + 35% trilingual concept/lexical overlap).

| Signal | Weight | Missing-Data Rule |
|---|---:|---|
| Category | 14% | Different category caps total score at `<= 20%` |
| Item Name (with cross-lingual upgrade) | 9% | Neutral if missing |
| Brand | 9% | Neutral if missing; conflict applies `-10` penalty |
| Model | 9% | Neutral if missing |
| Color (with BN/EN/Banglish canonicalization) | 5% | Neutral if missing |
| Text Understanding (Neural + Trilingual Lexical) | 20% | Neutral if missing |
| Location Proximity | 14% | Neutral if missing |
| Date & Time Proximity | 10% | Found >2 days before loss applies `-20` temporal conflict penalty |
| Unique Characteristics | 6% | Neutral if missing |
| Visual Similarity (pHash + OpenCLIP) | 14% | **Excluded from denominator unless BOTH reports have comparable eligible public photos** (non-duplicate different-angle pHash stays neutral when CLIP is absent) |

---

## 6. Database Schema (Migration `006_local_ai_engine.sql`)

All new tables are compatible with **AMPPS MySQL 8.0+** and the **SQLite test fallback**:

- `report_ai_embeddings`: Cached float vectors (`text` / `image`), keyed by `(report_type, report_id, embedding_type, image_slot_key, model_name)` with SHA-256 `content_hash` invalidation and `ON DELETE CASCADE` to `items` and `item_images`.
- `report_image_hashes`: Cached 64-bit `phash_hex` + `file_sha256` + dimensions for eligible public `item_images` (`ON DELETE CASCADE`).
- `report_ai_attributes`: Normalized text, detected language, extracted attributes JSON, predicted category, and optional AES-256-GCM `ocr_text_encrypted` (`ON DELETE CASCADE` to `items`, also purged on report soft-delete).
- `ai_model_registry`: Local model paths, licenses, dimensions, availability status, inference counts, latency averages, and last errors.
- `ai_processing_jobs`: Persistent local background queue with `UNIQUE(job_key)` deduplication, status, attempts, duration, and error tracking.
- `matches` extensions: `visual_score`, `explanation_text`, `matching_engine_mode`.
