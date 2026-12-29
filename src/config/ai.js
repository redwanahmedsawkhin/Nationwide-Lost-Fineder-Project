'use strict';

const fs = require('fs');
const path = require('path');
const env = require('./environment');
const db = require('./database');

/**
 * Approved local model directory — strictly confined inside project storage/.
 * All model paths configured via .env or Admin UI MUST resolve inside this directory.
 */
const DEFAULT_MODELS_DIR = path.resolve(env.rootDir, 'storage', 'ai-models');

function getApprovedModelsRoot() {
  const custom = process.env.LOCAL_AI_MODELS_DIR;
  if (custom && String(custom).trim()) {
    const resolved = path.resolve(env.rootDir, String(custom).trim());
    // Must remain inside project root to prevent arbitrary filesystem access
    if (resolved === env.rootDir || resolved.startsWith(env.rootDir + path.sep)) {
      return resolved;
    }
  }
  return DEFAULT_MODELS_DIR;
}

/**
 * Validates and resolves a model sub-path strictly inside the approved local models root.
 * Rejects path traversal (`..`), absolute paths, drive prefixes, null bytes, and invalid characters.
 */
function resolveSafeModelPath(relativePath, { allowBuiltin = false } = {}) {
  const raw = String(relativePath || '').trim();
  if (!raw || raw.length > 200) {
    throw new Error('Model path is required and must be under 200 characters.');
  }
  if (raw.includes('\0') || raw.includes('..') || raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:/.test(raw)) {
    throw new Error('Invalid model path: traversal or absolute paths are strictly forbidden.');
  }
  if (!/^[a-zA-Z0-9._/-]+$/.test(raw)) {
    throw new Error('Invalid model path: contains unsupported characters.');
  }
  if (allowBuiltin && raw.startsWith('builtin/')) {
    return {
      relativePath: raw,
      absolutePath: null,
      isBuiltin: true
    };
  }

  const root = getApprovedModelsRoot();
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(root, normalized);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Invalid model path: resolved path escapes approved model directory.');
  }

  return {
    relativePath: normalized,
    absolutePath: resolved,
    isBuiltin: false
  };
}

function parseBool(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'off'].includes(s)) return false;
  return fallback;
}

function getEnvAiDefaults() {
  const raw = process.env;
  return {
    localAiEnabled: parseBool(raw.LOCAL_AI_ENABLED, true),
    semanticTextEnabled: parseBool(raw.LOCAL_AI_SEMANTIC_TEXT_ENABLED, true),
    imageSimilarityEnabled: parseBool(raw.LOCAL_AI_IMAGE_SIMILARITY_ENABLED, true),
    visualEmbeddingEnabled: parseBool(raw.LOCAL_AI_VISUAL_EMBEDDING_ENABLED, true),
    ocrEnabled: parseBool(raw.LOCAL_AI_OCR_ENABLED, false),
    ocrAllowBengali: parseBool(raw.LOCAL_AI_OCR_ALLOW_BENGALI, false),
    textModelPath: String(raw.LOCAL_AI_TEXT_MODEL || 'Xenova/paraphrase-multilingual-MiniLM-L12-v2').trim(),
    imageModelPath: String(raw.LOCAL_AI_IMAGE_MODEL || 'Xenova/clip-vit-base-patch32').trim(),
    ocrLangPath: String(raw.LOCAL_AI_OCR_LANG_PATH || 'tessdata').trim(),
    // Strict offline enforcement at runtime: NEVER auto-download models on app boot or HTTP requests
    allowRemoteDownloadsAtRuntime: false,
    // Safety & Resource Budgets (tuned for local laptops including 7–8 GB RAM Windows systems)
    inferenceTimeoutMs: Math.max(2000, Math.min(60000, parseInt(raw.LOCAL_AI_TIMEOUT_MS || '25000', 10) || 25000)),
    maxConcurrentInferences: 1,
    maxQueueDepth: Math.max(10, Math.min(500, parseInt(raw.LOCAL_AI_MAX_QUEUE_DEPTH || '100', 10) || 100)),
    maxImageFileBytes: Math.min(env.uploads.maxFileSizeBytes, 5 * 1024 * 1024),
    maxImagePixels: 25_000_000, // 25 megapixels cap against decompression bombs
    // Calibrated similarity thresholds (not probabilities)
    thresholds: {
      phashExactMaxDistance: 4,      // 0..4 bits difference out of 64 = exact / resized duplicate
      phashNearDuplicateMax: 10,     // 5..10 bits difference = near-duplicate / cropped / re-encoded
      phashWeakMax: 16,              // 11..16 bits = weak perceptual similarity
      visualCosineHigh: 0.84,        // CLIP cosine >= 0.84 = strong visual similarity
      visualCosineModerate: 0.72,    // CLIP cosine 0.72..0.83 = moderate visual similarity
      semanticTextHigh: 0.72,        // Multilingual MiniLM cosine >= 0.72 = strong semantic text match
      semanticTextModerate: 0.55     // Multilingual MiniLM cosine 0.55..0.71 = moderate semantic text match
    },
    // Unified orchestrator weights (must preserve deterministic fallback without double-counting)
    unifiedWeights: {
      category: 14,
      item_name: 9,
      brand: 9,
      model: 9,
      color: 5,
      text_understanding: 20, // Blends semantic embedding + multilingual keyword/synonym overlap (no double-counting)
      location: 14,
      date_time: 10,
      unique_characteristics: 6,
      visual_similarity: 14   // Applied only when eligible public photos exist on BOTH reports; neutral when absent
    }
  };
}

let cachedSettings = null;
let cachedAt = 0;
const SETTINGS_CACHE_TTL_MS = 5000;

function invalidateAiConfigCache() {
  cachedSettings = null;
  cachedAt = 0;
}

/**
 * Loads effective Local AI configuration by merging safe .env defaults with
 * Admin-managed `platform_settings` overrides from the database.
 */
async function getEffectiveAiConfig({ forceRefresh = false } = {}) {
  if (!forceRefresh && cachedSettings && (Date.now() - cachedAt) < SETTINGS_CACHE_TTL_MS) {
    return cachedSettings;
  }

  const defaults = getEnvAiDefaults();
  const merged = {
    ...defaults,
    modelsRoot: getApprovedModelsRoot()
  };

  try {
    if (!db.getActiveClient()) {
      cachedSettings = merged;
      cachedAt = Date.now();
      return merged;
    }
    const [rows] = await db.query(
      "SELECT setting_key, setting_value FROM platform_settings WHERE setting_key LIKE 'ai_%'"
    );
    const map = new Map(rows.map((r) => [r.setting_key, r.setting_value]));

    if (map.has('ai_local_enabled')) merged.localAiEnabled = parseBool(map.get('ai_local_enabled'), merged.localAiEnabled);
    if (map.has('ai_semantic_text_enabled')) merged.semanticTextEnabled = parseBool(map.get('ai_semantic_text_enabled'), merged.semanticTextEnabled);
    if (map.has('ai_image_similarity_enabled')) merged.imageSimilarityEnabled = parseBool(map.get('ai_image_similarity_enabled'), merged.imageSimilarityEnabled);
    if (map.has('ai_visual_embedding_enabled')) merged.visualEmbeddingEnabled = parseBool(map.get('ai_visual_embedding_enabled'), merged.visualEmbeddingEnabled);
    if (map.has('ai_ocr_enabled')) merged.ocrEnabled = parseBool(map.get('ai_ocr_enabled'), merged.ocrEnabled);
    if (map.has('ai_ocr_allow_bengali')) merged.ocrAllowBengali = parseBool(map.get('ai_ocr_allow_bengali'), merged.ocrAllowBengali);

    if (map.has('ai_text_model_path')) {
      try {
        merged.textModelPath = resolveSafeModelPath(map.get('ai_text_model_path')).relativePath;
      } catch (_) {
        // Keep safe default if DB contains malformed path
      }
    }
    if (map.has('ai_image_model_path')) {
      try {
        merged.imageModelPath = resolveSafeModelPath(map.get('ai_image_model_path')).relativePath;
      } catch (_) {
        // Keep safe default
      }
    }
    if (map.has('ai_ocr_lang_path')) {
      try {
        merged.ocrLangPath = resolveSafeModelPath(map.get('ai_ocr_lang_path')).relativePath;
      } catch (_) {
        // Keep safe default
      }
    }
  } catch (_) {
    // Database might not be initialized yet in pure unit tests — use env defaults cleanly
  }

  cachedSettings = merged;
  cachedAt = Date.now();
  return merged;
}

function ensureModelsRootExists() {
  const root = getApprovedModelsRoot();
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  return root;
}

module.exports = {
  DEFAULT_MODELS_DIR,
  getApprovedModelsRoot,
  resolveSafeModelPath,
  getEnvAiDefaults,
  getEffectiveAiConfig,
  invalidateAiConfigCache,
  ensureModelsRootExists
};
