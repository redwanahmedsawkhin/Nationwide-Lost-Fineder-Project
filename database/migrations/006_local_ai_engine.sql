-- LostFinder Bangladesh — Migration 006: Phase 2 Local AI Matching & Intelligence Engine
-- Safe, non-destructive, reversible migration compatible with AMPPS MySQL 8.0+ and SQLite test fallback.
-- Stores derived local AI embeddings, perceptual image hashes, extracted attributes, model registry, and bounded local job queue.
-- NEVER stores external cloud tokens or unencrypted sensitive document OCR text.

-- 1. Cached Local AI Embeddings (Text & Eligible Public Item Images)
CREATE TABLE IF NOT EXISTS report_ai_embeddings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  report_type ENUM('lost','found') NOT NULL,
  report_id INT NOT NULL,
  item_id INT NOT NULL,
  embedding_type ENUM('text','image') NOT NULL DEFAULT 'text',
  image_slot_key VARCHAR(64) NOT NULL DEFAULT 'primary',
  source_image_id INT DEFAULT NULL,
  model_name VARCHAR(160) NOT NULL,
  content_hash VARCHAR(64) NOT NULL,
  dimensions INT NOT NULL,
  vector_json MEDIUMTEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_report_emb_slot (report_type, report_id, embedding_type, image_slot_key, model_name),
  CONSTRAINT fk_ai_emb_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_emb_image FOREIGN KEY (source_image_id) REFERENCES item_images(id) ON DELETE CASCADE,
  INDEX idx_ai_emb_report (report_type, report_id),
  INDEX idx_ai_emb_item (item_id),
  INDEX idx_ai_emb_type_model (embedding_type, model_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Cached Perceptual Hashes (64-bit DCT pHash) & Exact File Digests for Eligible Public Item Images
CREATE TABLE IF NOT EXISTS report_image_hashes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  item_image_id INT NOT NULL UNIQUE,
  report_type ENUM('lost','found') NOT NULL,
  report_id INT NOT NULL,
  phash_hex VARCHAR(16) NOT NULL,
  file_sha256 VARCHAR(64) NOT NULL,
  width INT DEFAULT NULL,
  height INT DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_img_hash_image FOREIGN KEY (item_image_id) REFERENCES item_images(id) ON DELETE CASCADE,
  INDEX idx_img_hash_report (report_type, report_id),
  INDEX idx_img_hash_phash (phash_hex),
  INDEX idx_img_hash_sha256 (file_sha256)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Extracted Multilingual Attributes, Category Predictions & Privacy-Protected Optional OCR Text
CREATE TABLE IF NOT EXISTS report_ai_attributes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  report_type ENUM('lost','found') NOT NULL,
  report_id INT NOT NULL,
  item_id INT NOT NULL,
  normalized_text TEXT NOT NULL,
  detected_language VARCHAR(24) NOT NULL DEFAULT 'unknown',
  extracted_attributes_json TEXT NOT NULL,
  predicted_category_id INT DEFAULT NULL,
  predicted_category_confidence DECIMAL(5,4) DEFAULT NULL,
  ocr_text_encrypted TEXT DEFAULT NULL,
  ocr_status ENUM('not_run','completed','skipped_private','skipped_disabled','failed') NOT NULL DEFAULT 'not_run',
  content_hash VARCHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_report_ai_attr (report_type, report_id),
  CONSTRAINT fk_ai_attr_item FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_attr_cat FOREIGN KEY (predicted_category_id) REFERENCES categories(id) ON DELETE SET NULL,
  INDEX idx_ai_attr_item (item_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Local AI Model Registry & Runtime Health Metrics
CREATE TABLE IF NOT EXISTS ai_model_registry (
  id INT AUTO_INCREMENT PRIMARY KEY,
  model_key VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  model_type ENUM('text_embedding','image_embedding','ocr','perceptual_hash') NOT NULL,
  provider VARCHAR(64) NOT NULL DEFAULT 'local_onnx',
  local_relative_path VARCHAR(255) NOT NULL,
  license VARCHAR(64) DEFAULT NULL,
  dimensions INT DEFAULT NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  status ENUM('not_installed','ready','loading','error','disabled') NOT NULL DEFAULT 'not_installed',
  last_health_check_at DATETIME DEFAULT NULL,
  avg_latency_ms DECIMAL(8,2) DEFAULT NULL,
  inference_count INT NOT NULL DEFAULT 0,
  error_count INT NOT NULL DEFAULT 0,
  last_error VARCHAR(500) DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Bounded Local AI Background Job Queue (No Redis or cloud queue required)
CREATE TABLE IF NOT EXISTS ai_processing_jobs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  job_key VARCHAR(120) NOT NULL UNIQUE,
  job_type ENUM('process_report','recompute_matches','rebuild_embeddings','ocr_extract') NOT NULL,
  report_type ENUM('lost','found') DEFAULT NULL,
  report_id INT DEFAULT NULL,
  payload_json TEXT DEFAULT NULL,
  status ENUM('queued','running','completed','failed','cancelled') NOT NULL DEFAULT 'queued',
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 3,
  error_message VARCHAR(500) DEFAULT NULL,
  duration_ms INT DEFAULT NULL,
  started_at DATETIME DEFAULT NULL,
  completed_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_ai_jobs_status (status, created_at),
  INDEX idx_ai_jobs_report (report_type, report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Extend matches table with visual similarity score, transparent explanation, and engine mode
ALTER TABLE matches ADD COLUMN visual_score DECIMAL(5,2) DEFAULT NULL AFTER semantic_score;
ALTER TABLE matches ADD COLUMN explanation_text TEXT DEFAULT NULL AFTER conflicting_attributes_json;
ALTER TABLE matches ADD COLUMN matching_engine_mode VARCHAR(40) NOT NULL DEFAULT 'deterministic' AFTER explanation_text;

-- 7. Seed default Local AI platform settings (preserving any existing values)
INSERT IGNORE INTO platform_settings (setting_key, setting_value, description) VALUES
  ('ai_local_enabled', 'true', 'Master switch for local privacy-preserving AI matching enhancements'),
  ('ai_semantic_text_enabled', 'true', 'Enable local multilingual semantic text embeddings (Bengali, English, Banglish)'),
  ('ai_image_similarity_enabled', 'true', 'Enable local perceptual image hashing (pHash) and visual similarity'),
  ('ai_visual_embedding_enabled', 'true', 'Enable optional local CLIP visual embeddings for public item photos'),
  ('ai_ocr_enabled', 'false', 'Enable opt-in local Tesseract OCR for public item photos (disabled by default for privacy)'),
  ('ai_ocr_allow_bengali', 'false', 'Enable local Bengali OCR when ben.traineddata is installed in storage/ai-models/tessdata'),
  ('ai_text_model_path', 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', 'Relative model path inside approved storage/ai-models directory for text embeddings'),
  ('ai_image_model_path', 'Xenova/clip-vit-base-patch32', 'Relative model path inside approved storage/ai-models directory for CLIP visual embeddings'),
  ('ai_ocr_lang_path', 'tessdata', 'Relative path inside approved storage/ai-models directory for Tesseract language data');

-- 8. Seed initial local AI model registry metadata
INSERT IGNORE INTO ai_model_registry (model_key, display_name, model_type, provider, local_relative_path, license, dimensions, is_enabled, status) VALUES
  ('phash_dct', '64-bit DCT Perceptual Hash (Local Sharp)', 'perceptual_hash', 'local_deterministic', 'builtin/dct-phash-64', 'MIT', 64, 1, 'ready'),
  ('text_embedding', 'Multilingual MiniLM-L12-v2 (ONNX Quantized)', 'text_embedding', 'local_onnx', 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', 'Apache-2.0', 384, 1, 'not_installed'),
  ('image_embedding', 'CLIP ViT-Base-Patch32 Vision (ONNX Quantized)', 'image_embedding', 'local_onnx', 'Xenova/clip-vit-base-patch32', 'MIT', 512, 1, 'not_installed'),
  ('ocr_eng', 'Tesseract OCR (English Local Traineddata)', 'ocr', 'local_tesseract', 'tessdata/eng.traineddata', 'Apache-2.0', NULL, 0, 'not_installed'),
  ('ocr_ben', 'Tesseract OCR (Bengali Local Traineddata)', 'ocr', 'local_tesseract', 'tessdata/ben.traineddata', 'Apache-2.0', NULL, 0, 'not_installed');
