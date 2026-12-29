'use strict';

const fs = require('fs');
let sharp = null;
try {
  sharp = require('sharp');
} catch (_) {
  sharp = null;
}
const db = require('../../config/database');
const aiConfig = require('../../config/ai');
const modelManager = require('./modelManager');
const imageHashService = require('./imageHashService');
const { cosineSimilarity } = require('./textMatchingService');

/**
 * Generates a 512-dim L2-normalized OpenCLIP visual embedding for a single local public image.
 * Strictly validates image integrity via sharp first, and NEVER downloads remote models.
 */
async function generateImageEmbeddingFromFile(filePath) {
  if (!sharp) {
    return { available: false, reason: 'sharp_unavailable', vector: null, dimensions: 0, modelName: null, latencyMs: 0 };
  }
  const cfg = aiConfig.getEnvAiDefaults();
  if (!filePath || !fs.existsSync(filePath)) {
    return { available: false, reason: 'file_missing', vector: null, dimensions: 0, modelName: null, latencyMs: 0 };
  }

  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0 || stat.size > cfg.maxImageFileBytes) {
    return { available: false, reason: 'file_size_invalid', vector: null, dimensions: 0, modelName: null, latencyMs: 0 };
  }

  return modelManager.withModelLock(async () => {
    const handle = await modelManager.getImageEmbeddingModel();
    if (!handle.available || !handle.bundle) {
      return {
        available: false,
        reason: handle.reason || 'image_model_unavailable',
        vector: null,
        dimensions: 0,
        modelName: handle.modelName,
        latencyMs: 0
      };
    }

    const t0 = performance.now();
    try {
      // Decode & resize safely with sharp first (defeats corrupt images & decompression bombs)
      const { data, info } = await sharp(filePath, { limitInputPixels: cfg.maxImagePixels, failOn: 'error' })
        .rotate()
        .resize(224, 224, { fit: 'cover' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const { processor, visionModel, RawImage } = handle.bundle;
      const rawImg = new RawImage(new Uint8ClampedArray(data), info.width, info.height, info.channels);
      const imageInputs = await processor(rawImg);
      const { image_embeds } = await visionModel(imageInputs);

      // L2 normalize embedding vector
      const rawArr = Array.from(image_embeds.data || []);
      let norm = 0;
      for (let i = 0; i < rawArr.length; i++) norm += rawArr[i] * rawArr[i];
      norm = Math.sqrt(norm) || 1;
      const vector = rawArr.map((v) => Number((v / norm).toFixed(6)));

      const latencyMs = performance.now() - t0;
      modelManager.recordMetric('image_embedding', { latencyMs });

      return {
        available: true,
        reason: null,
        vector,
        dimensions: vector.length,
        modelName: handle.modelName,
        latencyMs: Number(latencyMs.toFixed(2))
      };
    } catch (err) {
      modelManager.recordMetric('image_embedding', { error: err });
      return {
        available: false,
        reason: `visual_inference_error: ${err.message}`,
        vector: null,
        dimensions: 0,
        modelName: handle.modelName,
        latencyMs: Number((performance.now() - t0).toFixed(2))
      };
    }
  });
}

/**
 * Retrieves or computes & caches the CLIP visual embedding for an eligible public `item_images` row.
 * Private verification images and flagged sensitive images are strictly excluded.
 */
async function getOrComputeImageEmbedding(imageRow) {
  if (!imageHashService.isEligiblePublicImage(imageRow)) {
    return { eligible: false, available: false, reason: 'excluded_private_or_sensitive', vector: null };
  }

  const filePath = imageHashService.resolvePublicImageAbsolutePath(imageRow.filename);
  if (!filePath || !fs.existsSync(filePath)) {
    return { eligible: true, available: false, reason: 'file_missing', vector: null };
  }

  const check = await modelManager.checkImageModelAvailable();
  if (!check.available) {
    return { eligible: true, available: false, reason: check.reason, vector: null, modelName: check.modelName };
  }

  const modelName = check.modelName;
  const slotKey = `img_${imageRow.id}`;
  const fileSha = imageHashService.computeFileSha256(filePath);

  try {
    const existing = await db.queryOne(
      `SELECT id, content_hash, dimensions, vector_json
       FROM report_ai_embeddings
       WHERE report_type = ? AND report_id = ? AND embedding_type = 'image' AND image_slot_key = ? AND model_name = ?`,
      [imageRow.report_type, imageRow.report_id, slotKey, modelName]
    );

    if (existing && existing.content_hash === fileSha && existing.vector_json) {
      return {
        eligible: true,
        available: true,
        cached: true,
        reason: null,
        vector: JSON.parse(existing.vector_json),
        dimensions: existing.dimensions,
        modelName
      };
    }

    const gen = await generateImageEmbeddingFromFile(filePath);
    if (!gen.available || !gen.vector) {
      return { eligible: true, available: false, cached: false, reason: gen.reason, vector: null, modelName };
    }

    if (existing) {
      await db.execute(
        `UPDATE report_ai_embeddings
         SET content_hash = ?, dimensions = ?, vector_json = ?, source_image_id = ?, updated_at = NOW()
         WHERE id = ?`,
        [fileSha, gen.dimensions, JSON.stringify(gen.vector), imageRow.id, existing.id]
      );
    } else {
      await db.execute(
        `INSERT INTO report_ai_embeddings
         (report_type, report_id, item_id, embedding_type, image_slot_key, source_image_id, model_name, content_hash, dimensions, vector_json)
         VALUES (?, ?, ?, 'image', ?, ?, ?, ?, ?, ?)`,
        [imageRow.report_type, imageRow.report_id, imageRow.item_id, slotKey, imageRow.id, modelName, fileSha, gen.dimensions, JSON.stringify(gen.vector)]
      );
    }

    return {
      eligible: true,
      available: true,
      cached: false,
      reason: null,
      vector: gen.vector,
      dimensions: gen.dimensions,
      modelName,
      latencyMs: gen.latencyMs
    };
  } catch (err) {
    return { eligible: true, available: false, cached: false, reason: err.message, vector: null, modelName };
  }
}

/**
 * Indexes eligible public images for a report (max 3 public photos per report to keep CPU latency bounded).
 */
async function indexReportVisualEmbeddings(reportType, reportId, { maxImages = 3 } = {}) {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.imageSimilarityEnabled || !cfg.visualEmbeddingEnabled) {
    return { processed: 0, skipped: 0, available: false };
  }

  const [images] = await db.query(
    `SELECT id, item_id, report_type, report_id, filename, storage_zone, is_sensitive
     FROM item_images
     WHERE report_type = ? AND report_id = ? AND storage_zone = 'public' AND is_sensitive = 0
     ORDER BY id ASC
     LIMIT ${Math.max(1, Math.min(5, maxImages))}`,
    [reportType, reportId]
  );

  let processed = 0;
  let skipped = 0;
  for (const img of images) {
    const res = await getOrComputeImageEmbedding(img);
    if (res.available) processed += 1;
    else skipped += 1;
  }
  return { processed, skipped, available: processed > 0 };
}

function classifyVisualCosine(cosine) {
  const t = aiConfig.getEnvAiDefaults().thresholds;
  if (cosine === null || cosine === undefined) {
    return { level: 'unavailable', score: null, note: 'Visual embedding not available.' };
  }
  if (cosine >= t.visualCosineHigh) {
    return { level: 'high_visual_similarity', score: Number(cosine.toFixed(4)), note: `CLIP visual cosine ${cosine.toFixed(2)} indicates strong visual similarity.` };
  }
  if (cosine >= t.visualCosineModerate) {
    return { level: 'moderate_visual_similarity', score: Number(cosine.toFixed(4)), note: `CLIP visual cosine ${cosine.toFixed(2)} indicates moderate visual similarity.` };
  }
  return { level: 'low_visual_similarity', score: Number(cosine.toFixed(4)), note: `CLIP visual cosine ${cosine.toFixed(2)} indicates distinct visual appearance.` };
}

/**
 * Compares cached pHashes and (if available) CLIP visual embeddings between a Lost and Found report.
 * Returns neutral/unavailable cleanly when either report has no eligible public images.
 */
async function compareReportImages(lostReportId, foundReportId, preloaded = null) {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.imageSimilarityEnabled) {
    return { available: false, reason: 'disabled', visualSimilarity: null, phashBest: null, clipBest: null, method: 'disabled' };
  }

  const lostHashes = preloaded?.lostHashes ?? (await db.query(
    `SELECT rih.phash_hex, rih.file_sha256
     FROM report_image_hashes rih
     JOIN item_images ii ON rih.item_image_id = ii.id
     WHERE rih.report_type = 'lost' AND rih.report_id = ? AND ii.storage_zone = 'public' AND ii.is_sensitive = 0`,
    [lostReportId]
  ))[0];

  const foundHashes = preloaded?.foundHashes ?? (await db.query(
    `SELECT rih.phash_hex, rih.file_sha256
     FROM report_image_hashes rih
     JOIN item_images ii ON rih.item_image_id = ii.id
     WHERE rih.report_type = 'found' AND rih.report_id = ? AND ii.storage_zone = 'public' AND ii.is_sensitive = 0`,
    [foundReportId]
  ))[0];

  const lostEmbeddings = preloaded?.lostEmbeddings ?? (await db.query(
    `SELECT rae.vector_json
     FROM report_ai_embeddings rae
     JOIN item_images ii ON rae.source_image_id = ii.id
     WHERE rae.report_type = 'lost' AND rae.report_id = ? AND rae.embedding_type = 'image'
       AND ii.storage_zone = 'public' AND ii.is_sensitive = 0`,
    [lostReportId]
  ))[0];

  const foundEmbeddings = preloaded?.foundEmbeddings ?? (await db.query(
    `SELECT rae.vector_json
     FROM report_ai_embeddings rae
     JOIN item_images ii ON rae.source_image_id = ii.id
     WHERE rae.report_type = 'found' AND rae.report_id = ? AND rae.embedding_type = 'image'
       AND ii.storage_zone = 'public' AND ii.is_sensitive = 0`,
    [foundReportId]
  ))[0];

  let bestPhashDist = null;
  for (const lh of lostHashes) {
    for (const fh of foundHashes) {
      const d = imageHashService.hammingDistance(lh.phash_hex, fh.phash_hex);
      if (d !== null && (bestPhashDist === null || d < bestPhashDist)) {
        bestPhashDist = d;
      }
    }
  }
  const phashBest = bestPhashDist !== null ? imageHashService.classifyPhashDistance(bestPhashDist) : null;

  let bestClipCosine = null;
  if (cfg.visualEmbeddingEnabled && lostEmbeddings.length > 0 && foundEmbeddings.length > 0) {
    const parsedLost = lostEmbeddings.map((r) => (typeof r.vector_json === 'string' ? JSON.parse(r.vector_json) : r.vector_json));
    const parsedFound = foundEmbeddings.map((r) => (typeof r.vector_json === 'string' ? JSON.parse(r.vector_json) : r.vector_json));
    for (const lv of parsedLost) {
      for (const fv of parsedFound) {
        const cos = cosineSimilarity(lv, fv);
        if (cos !== null && (bestClipCosine === null || cos > bestClipCosine)) {
          bestClipCosine = Math.max(0, cos);
        }
      }
    }
  }
  const clipBest = bestClipCosine !== null ? classifyVisualCosine(bestClipCosine) : null;

  if (!phashBest && !clipBest) {
    return { available: false, reason: 'no_comparable_public_images', visualSimilarity: null, phashBest: null, clipBest: null, method: 'none' };
  }

  // Combine without double-counting:
  // - If CLIP visual embedding is available, use calibrated CLIP similarity (with bonus if exact/near-duplicate pHash)
  // - If only pHash is available, ONLY treat near/exact duplicates (<= 10 bits) as strong signal; distinct photos with different angles stay neutral!
  let visualSimilarity = null;
  let method = 'phash_only';

  if (clipBest && clipBest.score !== null) {
    // Calibrate CLIP cosine (unrelated photos typically score ~0.45-0.60 in ViT-B/32; similar items score >=0.72)
    const calibratedClip = Math.max(0, Math.min(1, (clipBest.score - 0.50) / 0.42));
    if (phashBest && phashBest.isDuplicateImage) {
      visualSimilarity = Math.max(calibratedClip, phashBest.similarity);
      method = 'clip_plus_phash';
    } else {
      visualSimilarity = calibratedClip;
      method = 'clip_visual';
    }
  } else if (phashBest && phashBest.isDuplicateImage) {
    visualSimilarity = phashBest.similarity;
    method = 'phash_duplicate';
  } else {
    // Two different photos of the same object naturally have high pHash distance — treat as neutral (null), NOT a mismatch!
    visualSimilarity = null;
    method = 'phash_non_duplicate_neutral';
  }

  return {
    available: visualSimilarity !== null,
    reason: null,
    visualSimilarity: visualSimilarity === null ? null : Number(visualSimilarity.toFixed(4)),
    phashBest,
    clipBest,
    reusedPhotoDetected: Boolean(phashBest && phashBest.isDuplicateImage),
    method
  };
}

module.exports = {
  generateImageEmbeddingFromFile,
  getOrComputeImageEmbedding,
  indexReportVisualEmbeddings,
  classifyVisualCosine,
  compareReportImages
};
