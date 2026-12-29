'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const db = require('../../config/database');
const aiConfig = require('../../config/ai');

let transformersModulePromise = null;
let loadedTextPipeline = null;
let loadedTextModelPath = null;
let loadedImageBundle = null; // { processor, visionModel, RawImage }
let loadedImageModelPath = null;

// Single-flight async mutex ensuring at most 1 ONNX model load/inference/eviction executes at once.
// Prevents "Session already disposed" races when background jobs overlap with foreground requests.
let modelLockChain = Promise.resolve();
function withModelLock(fn) {
  const next = modelLockChain.then(() => fn(), () => fn());
  modelLockChain = next.catch(() => {});
  return next;
}

// In-memory runtime metrics (persisted to ai_model_registry asynchronously when DB is ready)
const runtimeMetrics = {
  phash_dct: { inferenceCount: 0, errorCount: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null },
  text_embedding: { inferenceCount: 0, errorCount: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null },
  image_embedding: { inferenceCount: 0, errorCount: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null },
  ocr_eng: { inferenceCount: 0, errorCount: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null },
  ocr_ben: { inferenceCount: 0, errorCount: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null }
};

function hasOnnxFileRecursive(dirPath, filterFn = null) {
  if (!dirPath || !fs.existsSync(dirPath)) return null;
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.onnx')) {
        if (!filterFn || filterFn(entry.name.toLowerCase(), full)) {
          return full;
        }
      }
    }
  }
  return null;
}

function getDirSizeMb(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return 0;
  let bytes = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) {
        try {
          bytes += fs.statSync(full).size;
        } catch (_) {
          // ignore
        }
      }
    }
  }
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

function detectInstalledDtype(modelDir, preferredPrefix = 'model') {
  const onnxDir = path.join(modelDir, 'onnx');
  if (!fs.existsSync(onnxDir)) return undefined;
  const files = fs.readdirSync(onnxDir).map((f) => f.toLowerCase());
  if (files.includes(`${preferredPrefix}_quantized.onnx`)) return 'q8';
  if (files.includes(`${preferredPrefix}_int8.onnx`)) return 'int8';
  if (files.includes(`${preferredPrefix}_uint8.onnx`)) return 'uint8';
  if (files.includes(`${preferredPrefix}_fp16.onnx`)) return 'fp16';
  if (files.includes(`${preferredPrefix}.onnx`)) return 'fp32';
  return undefined;
}

async function getTransformersModule() {
  if (!transformersModulePromise) {
    transformersModulePromise = import('@huggingface/transformers').then((mod) => {
      // Strictly enforce OFFLINE-ONLY local model loading during normal runtime
      mod.env.allowRemoteModels = false;
      mod.env.allowLocalModels = true;
      mod.env.localModelPath = aiConfig.getApprovedModelsRoot();
      mod.env.useBrowserCache = false;
      return mod;
    });
  }
  const mod = await transformersModulePromise;
  // Refresh localModelPath in case env changed in tests
  mod.env.allowRemoteModels = false;
  mod.env.allowLocalModels = true;
  mod.env.localModelPath = aiConfig.getApprovedModelsRoot();
  return mod;
}

function recordMetric(modelKey, { latencyMs = null, error = null } = {}) {
  const m = runtimeMetrics[modelKey];
  if (!m) return;
  if (error) {
    m.errorCount += 1;
    m.lastError = String(error.message || error).slice(0, 480);
  } else if (latencyMs !== null && Number.isFinite(latencyMs)) {
    m.inferenceCount += 1;
    m.totalLatencyMs += latencyMs;
    m.lastLatencyMs = Number(latencyMs.toFixed(2));
    m.lastError = null;
  }

  // Non-blocking sync to DB registry ONLY when database is already initialized
  if (!db.getActiveClient()) return;
  const avg = m.inferenceCount > 0 ? Number((m.totalLatencyMs / m.inferenceCount).toFixed(2)) : null;
  db.execute(
    `UPDATE ai_model_registry
     SET avg_latency_ms = COALESCE(?, avg_latency_ms),
         inference_count = inference_count + ?,
         error_count = error_count + ?,
         last_error = ?,
         last_health_check_at = NOW(),
         status = CASE WHEN ? IS NOT NULL THEN 'error' ELSE 'ready' END
     WHERE model_key = ?`,
    [
      avg,
      error ? 0 : 1,
      error ? 1 : 0,
      m.lastError,
      error ? m.lastError : null,
      modelKey
    ]
  ).catch(() => {
    // Non-fatal in unit tests without DB
  });
}

/**
 * Memory-aware eviction: on machines with <= 8 GB RAM, avoid keeping both
 * the multilingual text model and CLIP vision model resident simultaneously.
 */
async function unloadTextModel() {
  if (loadedTextPipeline) {
    try {
      if (typeof loadedTextPipeline.dispose === 'function') {
        await loadedTextPipeline.dispose();
      }
    } catch (_) {
      // ignore dispose errors
    }
    loadedTextPipeline = null;
    loadedTextModelPath = null;
  }
}

async function unloadImageModel() {
  if (loadedImageBundle) {
    try {
      if (loadedImageBundle.visionModel && typeof loadedImageBundle.visionModel.dispose === 'function') {
        await loadedImageBundle.visionModel.dispose();
      }
    } catch (_) {
      // ignore dispose errors
    }
    loadedImageBundle = null;
    loadedImageModelPath = null;
  }
}

async function unloadAllModels() {
  return withModelLock(async () => {
    await unloadTextModel();
    await unloadImageModel();
  });
}

function shouldEnforceSingleModelMemoryGuard() {
  const totalRamGb = os.totalmem() / (1024 ** 3);
  return totalRamGb <= 10;
}

/**
 * Inspects local disk for installed models strictly inside the approved models directory.
 * Never makes network requests and never auto-downloads.
 */
async function inspectLocalModels() {
  const cfg = await aiConfig.getEffectiveAiConfig();
  const root = cfg.modelsRoot;

  let textResolved;
  let imageResolved;
  let ocrResolved;
  try { textResolved = aiConfig.resolveSafeModelPath(cfg.textModelPath); } catch (_) { textResolved = null; }
  try { imageResolved = aiConfig.resolveSafeModelPath(cfg.imageModelPath); } catch (_) { imageResolved = null; }
  try { ocrResolved = aiConfig.resolveSafeModelPath(cfg.ocrLangPath); } catch (_) { ocrResolved = null; }

  const textOnnx = textResolved
    ? (fs.existsSync(path.join(textResolved.absolutePath, 'config.json'))
        ? hasOnnxFileRecursive(textResolved.absolutePath)
        : null)
    : null;

  const imageOnnx = imageResolved
    ? (fs.existsSync(path.join(imageResolved.absolutePath, 'config.json'))
        ? hasOnnxFileRecursive(imageResolved.absolutePath, (name) => name.includes('vision') || name.includes('model'))
        : null)
    : null;

  const findTrainedData = (lang) => {
    if (!ocrResolved || !fs.existsSync(ocrResolved.absolutePath)) return null;
    const plain = path.join(ocrResolved.absolutePath, `${lang}.traineddata`);
    const gz = path.join(ocrResolved.absolutePath, `${lang}.traineddata.gz`);
    if (fs.existsSync(plain)) return plain;
    if (fs.existsSync(gz)) return gz;
    return null;
  };

  const ocrEngFile = findTrainedData('eng');
  const ocrBenFile = findTrainedData('ben');

  const models = {
    phash_dct: {
      key: 'phash_dct',
      name: '64-bit DCT Perceptual Hash (Local Sharp)',
      kind: 'deterministic_algorithm',
      enabled: cfg.localAiEnabled && cfg.imageSimilarityEnabled,
      installed: true,
      loaded: true,
      relativePath: 'builtin/dct-phash-64',
      diskSizeMb: 0,
      status: (cfg.localAiEnabled && cfg.imageSimilarityEnabled) ? 'ready' : 'disabled',
      metrics: buildMetricSummary('phash_dct')
    },
    text_embedding: {
      key: 'text_embedding',
      name: 'Multilingual Text Embeddings (ONNX Local)',
      kind: 'neural_ml_inference',
      enabled: cfg.localAiEnabled && cfg.semanticTextEnabled,
      installed: Boolean(textOnnx),
      loaded: Boolean(loadedTextPipeline && loadedTextModelPath === (textResolved && textResolved.relativePath)),
      relativePath: textResolved ? textResolved.relativePath : cfg.textModelPath,
      diskSizeMb: textOnnx && textResolved ? getDirSizeMb(textResolved.absolutePath) : 0,
      status: !(cfg.localAiEnabled && cfg.semanticTextEnabled)
        ? 'disabled'
        : (textOnnx ? 'ready' : 'not_installed'),
      metrics: buildMetricSummary('text_embedding')
    },
    image_embedding: {
      key: 'image_embedding',
      name: 'OpenCLIP Visual Embeddings (ONNX Local)',
      kind: 'neural_ml_inference',
      enabled: cfg.localAiEnabled && cfg.imageSimilarityEnabled && cfg.visualEmbeddingEnabled,
      installed: Boolean(imageOnnx),
      loaded: Boolean(loadedImageBundle && loadedImageModelPath === (imageResolved && imageResolved.relativePath)),
      relativePath: imageResolved ? imageResolved.relativePath : cfg.imageModelPath,
      diskSizeMb: imageOnnx && imageResolved ? getDirSizeMb(imageResolved.absolutePath) : 0,
      status: !(cfg.localAiEnabled && cfg.imageSimilarityEnabled && cfg.visualEmbeddingEnabled)
        ? 'disabled'
        : (imageOnnx ? 'ready' : 'not_installed'),
      metrics: buildMetricSummary('image_embedding')
    },
    ocr_eng: {
      key: 'ocr_eng',
      name: 'Local Tesseract OCR (English)',
      kind: 'local_ocr_engine',
      enabled: cfg.localAiEnabled && cfg.ocrEnabled,
      installed: Boolean(ocrEngFile),
      loaded: false,
      relativePath: `${ocrResolved ? ocrResolved.relativePath : cfg.ocrLangPath}/eng.traineddata`,
      diskSizeMb: ocrEngFile ? Number((fs.statSync(ocrEngFile).size / (1024 * 1024)).toFixed(2)) : 0,
      status: !(cfg.localAiEnabled && cfg.ocrEnabled)
        ? 'disabled'
        : (ocrEngFile ? 'ready' : 'not_installed'),
      metrics: buildMetricSummary('ocr_eng')
    },
    ocr_ben: {
      key: 'ocr_ben',
      name: 'Local Tesseract OCR (Bengali)',
      kind: 'local_ocr_engine',
      enabled: cfg.localAiEnabled && cfg.ocrEnabled && cfg.ocrAllowBengali,
      installed: Boolean(ocrBenFile),
      loaded: false,
      relativePath: `${ocrResolved ? ocrResolved.relativePath : cfg.ocrLangPath}/ben.traineddata`,
      diskSizeMb: ocrBenFile ? Number((fs.statSync(ocrBenFile).size / (1024 * 1024)).toFixed(2)) : 0,
      status: !(cfg.localAiEnabled && cfg.ocrEnabled && cfg.ocrAllowBengali)
        ? 'disabled'
        : (ocrBenFile ? 'ready' : 'not_installed'),
      metrics: buildMetricSummary('ocr_ben')
    }
  };

  // Sync discovered statuses into ai_model_registry ONLY when DB is already initialized
  if (db.getActiveClient()) {
    for (const m of Object.values(models)) {
      db.execute(
        `UPDATE ai_model_registry SET status = ?, is_enabled = ?, local_relative_path = ?, last_health_check_at = NOW() WHERE model_key = ?`,
        [m.status, m.enabled ? 1 : 0, m.relativePath, m.key]
      ).catch(() => {});
    }
  }

  return {
    modelsRoot: root,
    modelsRootExists: fs.existsSync(root),
    offlineOnlyEnforced: true,
    models
  };
}

function buildMetricSummary(key) {
  const m = runtimeMetrics[key] || { inferenceCount: 0, errorCount: 0, totalLatencyMs: 0, lastLatencyMs: null, lastError: null };
  return {
    inferenceCount: m.inferenceCount,
    errorCount: m.errorCount,
    avgLatencyMs: m.inferenceCount > 0 ? Number((m.totalLatencyMs / m.inferenceCount).toFixed(2)) : null,
    lastLatencyMs: m.lastLatencyMs,
    lastError: m.lastError
  };
}

/**
 * Lazily loads the local ONNX multilingual text embedding pipeline.
 * Returns null if disabled or model files are not installed locally.
 * NEVER triggers a remote download.
 */
async function getTextEmbeddingPipeline() {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.semanticTextEnabled) {
    return { available: false, reason: 'disabled_by_config', pipeline: null, modelName: cfg.textModelPath };
  }

  let resolved;
  try {
    resolved = aiConfig.resolveSafeModelPath(cfg.textModelPath);
  } catch (err) {
    return { available: false, reason: err.message, pipeline: null, modelName: cfg.textModelPath };
  }

  const onnxFile = fs.existsSync(path.join(resolved.absolutePath, 'config.json'))
    ? hasOnnxFileRecursive(resolved.absolutePath)
    : null;
  if (!onnxFile) {
    return {
      available: false,
      reason: 'local_model_not_installed',
      pipeline: null,
      modelName: resolved.relativePath
    };
  }

  if (loadedTextPipeline && loadedTextModelPath === resolved.relativePath) {
    return { available: true, reason: null, pipeline: loadedTextPipeline, modelName: resolved.relativePath };
  }

  try {
    if (shouldEnforceSingleModelMemoryGuard()) {
      await unloadImageModel();
    }
    const tf = await getTransformersModule();
    const dtype = detectInstalledDtype(resolved.absolutePath, 'model');
    const pipeOpts = { local_files_only: true };
    if (dtype) pipeOpts.dtype = dtype;
    loadedTextPipeline = await tf.pipeline('feature-extraction', resolved.relativePath, pipeOpts);
    loadedTextModelPath = resolved.relativePath;
    return { available: true, reason: null, pipeline: loadedTextPipeline, modelName: resolved.relativePath };
  } catch (err) {
    recordMetric('text_embedding', { error: err });
    return { available: false, reason: `load_failed: ${err.message}`, pipeline: null, modelName: resolved.relativePath };
  }
}

/**
 * Lazily loads the local ONNX CLIP vision model for image embeddings.
 * Returns null if disabled or model files are not installed locally.
 * NEVER triggers a remote download.
 */
async function getImageEmbeddingModel() {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.imageSimilarityEnabled || !cfg.visualEmbeddingEnabled) {
    return { available: false, reason: 'disabled_by_config', bundle: null, modelName: cfg.imageModelPath };
  }

  let resolved;
  try {
    resolved = aiConfig.resolveSafeModelPath(cfg.imageModelPath);
  } catch (err) {
    return { available: false, reason: err.message, bundle: null, modelName: cfg.imageModelPath };
  }

  const onnxFile = fs.existsSync(path.join(resolved.absolutePath, 'config.json'))
    ? hasOnnxFileRecursive(resolved.absolutePath, (name) => name.includes('vision') || name.includes('model'))
    : null;
  if (!onnxFile) {
    return {
      available: false,
      reason: 'local_model_not_installed',
      bundle: null,
      modelName: resolved.relativePath
    };
  }

  if (loadedImageBundle && loadedImageModelPath === resolved.relativePath) {
    return { available: true, reason: null, bundle: loadedImageBundle, modelName: resolved.relativePath };
  }

  try {
    if (shouldEnforceSingleModelMemoryGuard()) {
      await unloadTextModel();
    }
    const tf = await getTransformersModule();
    const dtype = detectInstalledDtype(resolved.absolutePath, 'vision_model');
    const opts = { local_files_only: true };
    if (dtype) opts.dtype = dtype;

    const processor = await tf.AutoProcessor.from_pretrained(resolved.relativePath, { local_files_only: true });
    const visionModel = await tf.CLIPVisionModelWithProjection.from_pretrained(resolved.relativePath, opts);
    loadedImageBundle = { processor, visionModel, RawImage: tf.RawImage };
    loadedImageModelPath = resolved.relativePath;
    return { available: true, reason: null, bundle: loadedImageBundle, modelName: resolved.relativePath };
  } catch (err) {
    recordMetric('image_embedding', { error: err });
    return { available: false, reason: `load_failed: ${err.message}`, bundle: null, modelName: resolved.relativePath };
  }
}

async function getSystemHealthSummary() {
  const cfg = await aiConfig.getEffectiveAiConfig();
  const inspection = await inspectLocalModels();
  const mem = process.memoryUsage();
  return {
    config: {
      localAiEnabled: cfg.localAiEnabled,
      semanticTextEnabled: cfg.semanticTextEnabled,
      imageSimilarityEnabled: cfg.imageSimilarityEnabled,
      visualEmbeddingEnabled: cfg.visualEmbeddingEnabled,
      ocrEnabled: cfg.ocrEnabled,
      ocrAllowBengali: cfg.ocrAllowBengali,
      textModelPath: cfg.textModelPath,
      imageModelPath: cfg.imageModelPath,
      ocrLangPath: cfg.ocrLangPath,
      offlineOnlyEnforced: true,
      externalCloudApisUsed: false
    },
    hardware: {
      cpuModel: (os.cpus()[0] && os.cpus()[0].model) || 'Unknown CPU',
      cpuCores: os.cpus().length,
      totalRamGb: Number((os.totalmem() / (1024 ** 3)).toFixed(2)),
      freeRamGb: Number((os.freemem() / (1024 ** 3)).toFixed(2)),
      processRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      singleModelMemoryGuard: shouldEnforceSingleModelMemoryGuard()
    },
    modelsRoot: inspection.modelsRoot,
    models: inspection.models
  };
}

async function checkTextModelAvailable() {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.semanticTextEnabled) {
    return { available: false, reason: 'disabled_by_config', modelName: cfg.textModelPath };
  }
  let resolved;
  try {
    resolved = aiConfig.resolveSafeModelPath(cfg.textModelPath);
  } catch (err) {
    return { available: false, reason: err.message, modelName: cfg.textModelPath };
  }
  const onnxFile = fs.existsSync(path.join(resolved.absolutePath, 'config.json'))
    ? hasOnnxFileRecursive(resolved.absolutePath)
    : null;
  if (!onnxFile) {
    return { available: false, reason: 'local_model_not_installed', modelName: resolved.relativePath };
  }
  return { available: true, reason: null, modelName: resolved.relativePath, absolutePath: resolved.absolutePath };
}

async function checkImageModelAvailable() {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.imageSimilarityEnabled || !cfg.visualEmbeddingEnabled) {
    return { available: false, reason: 'disabled_by_config', modelName: cfg.imageModelPath };
  }
  let resolved;
  try {
    resolved = aiConfig.resolveSafeModelPath(cfg.imageModelPath);
  } catch (err) {
    return { available: false, reason: err.message, modelName: cfg.imageModelPath };
  }
  const onnxFile = fs.existsSync(path.join(resolved.absolutePath, 'config.json'))
    ? hasOnnxFileRecursive(resolved.absolutePath, (name) => name.includes('vision') || name.includes('model'))
    : null;
  if (!onnxFile) {
    return { available: false, reason: 'local_model_not_installed', modelName: resolved.relativePath };
  }
  return { available: true, reason: null, modelName: resolved.relativePath, absolutePath: resolved.absolutePath };
}

module.exports = {
  withModelLock,
  checkTextModelAvailable,
  checkImageModelAvailable,
  inspectLocalModels,
  getTextEmbeddingPipeline,
  getImageEmbeddingModel,
  recordMetric,
  unloadTextModel,
  unloadImageModel,
  unloadAllModels,
  getSystemHealthSummary
};
