'use strict';

const db = require('../../config/database');
const aiConfig = require('../../config/ai');
const privacyService = require('../privacyService');
const textMatching = require('./textMatchingService');
const imageHashService = require('./imageHashService');
const imageMatchingService = require('./imageMatchingService');
const categoryPredictionService = require('./categoryPredictionService');
const ocrService = require('./ocrService');
const { jobQueue } = require('./jobQueueService');

/**
 * Generates a transparent, human-readable match explanation strictly from PUBLIC attributes.
 * Never reveals private finder details, private images, or encrypted verification answers.
 * Never labels scores as probabilities or claims proof of ownership.
 */
function buildMatchExplanation({ matchedSignals, conflictingSignals, semanticInfo, visualInfo, engineMode }) {
  const parts = [];

  if (matchedSignals.length > 0) {
    const cleanList = matchedSignals.slice(0, 6).join(', ');
    parts.push(`Possible match because the ${cleanList} are similar.`);
  } else {
    parts.push('Low-to-moderate similarity across available public report fields.');
  }

  if (semanticInfo && semanticInfo.method === 'neural_hybrid' && semanticInfo.semanticScore >= 0.55) {
    parts.push(`Local multilingual semantic text similarity was ${Math.round(semanticInfo.semanticScore * 100)}%.`);
  } else if (semanticInfo && semanticInfo.matchedConcepts && semanticInfo.matchedConcepts.length > 0) {
    const cleanConcepts = semanticInfo.matchedConcepts
      .filter((c) => !c.startsWith('action_'))
      .slice(0, 4)
      .map((c) => c.replace(/^color_|^loc_/, '').replace(/_/g, ' '));
    if (cleanConcepts.length > 0) {
      parts.push(`Shared multilingual concepts: ${cleanConcepts.join(', ')}.`);
    }
  }

  if (visualInfo && visualInfo.reusedPhotoDetected) {
    parts.push('Uploaded public photographs have a very close perceptual hash (possible exact or resized duplicate photo).');
  } else if (visualInfo && visualInfo.clipBest && visualInfo.clipBest.level !== 'low_visual_similarity') {
    parts.push(`Local visual comparison detected ${visualInfo.clipBest.level.replace(/_/g, ' ')}.`);
  }

  if (conflictingSignals.length > 0) {
    parts.push(`Note potential differences in: ${conflictingSignals.slice(0, 3).join(', ')}.`);
  }

  if (engineMode === 'deterministic') {
    parts.push('Calculated using the deterministic weighted matching engine.');
  }

  parts.push('Match scores are assistive suggestions only and do not verify ownership.');
  return parts.join(' ');
}

/**
 * Computes a unified score combining deterministic 9-attribute signals with:
 * - Local multilingual text understanding (ONNX semantic embedding + Bengali/English/Banglish concepts)
 * - Local visual similarity (64-bit DCT pHash + optional CLIP image embedding)
 *
 * Rules strictly enforced:
 * 1. No double-counting: description + semantic text are merged into one `text_understanding` slot.
 * 2. Missing data (including missing photos) is neutral — NEVER treated as a mismatch.
 * 3. Contradictory category, impossible dates, or conflicting brands apply explicit penalties.
 * 4. When local AI is disabled, returns pure deterministic result cleanly.
 */
function calculateUnifiedMatch(baseResult, { lost, found, textSim = null, visualComp = null, localAiEnabled = true } = {}) {
  if (!localAiEnabled) {
    const explanationText = buildMatchExplanation({
      matchedSignals: baseResult.matchedAttributes.map((a) => a.toLowerCase()),
      conflictingSignals: baseResult.conflictingAttributes,
      semanticInfo: null,
      visualInfo: null,
      engineMode: 'deterministic'
    });
    return {
      ...baseResult,
      semanticScore: null,
      visualScore: null,
      explanationText,
      matchingEngineMode: 'deterministic'
    };
  }

  const weights = aiConfig.getEnvAiDefaults().unifiedWeights;
  const baseAttr = baseResult.attributeScores || {};

  // Build unified breakdown without double-counting description & semantic text
  const breakdown = {
    category: {
      weight: weights.category,
      similarity: baseAttr.category ? baseAttr.category.similarity : null,
      points: baseAttr.category && baseAttr.category.similarity !== null
        ? Number((baseAttr.category.similarity * weights.category).toFixed(2))
        : 0
    },
    item_name: {
      weight: weights.item_name,
      similarity: baseAttr.item_name ? baseAttr.item_name.similarity : null,
      points: baseAttr.item_name && baseAttr.item_name.similarity !== null
        ? Number((baseAttr.item_name.similarity * weights.item_name).toFixed(2))
        : 0
    },
    brand: {
      weight: weights.brand,
      similarity: baseAttr.brand ? baseAttr.brand.similarity : null,
      points: baseAttr.brand && baseAttr.brand.similarity !== null
        ? Number((baseAttr.brand.similarity * weights.brand).toFixed(2))
        : 0
    },
    model: {
      weight: weights.model,
      similarity: baseAttr.model ? baseAttr.model.similarity : null,
      points: baseAttr.model && baseAttr.model.similarity !== null
        ? Number((baseAttr.model.similarity * weights.model).toFixed(2))
        : 0
    },
    color: {
      weight: weights.color,
      similarity: baseAttr.color ? baseAttr.color.similarity : null,
      points: baseAttr.color && baseAttr.color.similarity !== null
        ? Number((baseAttr.color.similarity * weights.color).toFixed(2))
        : 0
    },
    text_understanding: {
      weight: weights.text_understanding,
      similarity: textSim && textSim.score !== null ? textSim.score : (baseAttr.description ? baseAttr.description.similarity : null),
      points: 0,
      detail: textSim
        ? (textSim.method === 'neural_hybrid'
            ? `Local neural semantic (${Math.round((textSim.semanticScore || 0) * 100)}%) + multilingual concepts`
            : 'Multilingual Bengali/English/Banglish token & synonym match')
        : 'Deterministic description overlap'
    },
    location: {
      weight: weights.location,
      similarity: baseAttr.location ? baseAttr.location.similarity : null,
      points: baseAttr.location && baseAttr.location.similarity !== null
        ? Number((baseAttr.location.similarity * weights.location).toFixed(2))
        : 0,
      detail: baseAttr.location ? baseAttr.location.detail : null
    },
    date_time: {
      weight: weights.date_time,
      similarity: baseAttr.date_time ? baseAttr.date_time.similarity : null,
      points: baseAttr.date_time && baseAttr.date_time.similarity !== null
        ? Number((baseAttr.date_time.similarity * weights.date_time).toFixed(2))
        : 0,
      detail: baseAttr.date_time ? baseAttr.date_time.detail : null
    },
    unique_characteristics: {
      weight: weights.unique_characteristics,
      similarity: baseAttr.unique_characteristics ? baseAttr.unique_characteristics.similarity : null,
      points: baseAttr.unique_characteristics && baseAttr.unique_characteristics.similarity !== null
        ? Number((baseAttr.unique_characteristics.similarity * weights.unique_characteristics).toFixed(2))
        : 0
    },
    visual_similarity: {
      weight: weights.visual_similarity,
      similarity: visualComp && visualComp.available ? visualComp.visualSimilarity : null,
      points: 0,
      detail: visualComp && visualComp.available
        ? (visualComp.reusedPhotoDetected
            ? `Perceptual hash near/exact duplicate (Hamming ${visualComp.phashBest.distance}/64)`
            : `Local visual embedding (${visualComp.method})`)
        : 'No comparable public item photos (treated neutrally)'
    }
  };

  // Also upgrade item_name and color using trilingual concept extraction when base deterministic missed cross-script match
  if (breakdown.color.similarity === null || breakdown.color.similarity === 0) {
    const attrL = textMatching.extractStructuredAttributes(`${lost.item_name || ''} ${lost.color || ''} ${lost.description || ''}`);
    const attrF = textMatching.extractStructuredAttributes(`${found.item_name || ''} ${found.color || ''} ${found.description || ''}`);
    if (attrL.color && attrF.color) {
      const cSim = attrL.color.toLowerCase() === attrF.color.toLowerCase() ? 1.0 : 0.0;
      breakdown.color.similarity = cSim;
      breakdown.color.points = Number((cSim * weights.color).toFixed(2));
    }
  }

  if (breakdown.item_name.similarity !== null && breakdown.item_name.similarity < 0.55) {
    const lexName = textMatching.computeMultilingualLexicalSimilarity(lost.item_name, found.item_name);
    if (lexName.score !== null && lexName.score > breakdown.item_name.similarity) {
      breakdown.item_name.similarity = lexName.score;
      breakdown.item_name.points = Number((lexName.score * weights.item_name).toFixed(2));
      breakdown.item_name.detail = 'Cross-lingual Bengali/English/Banglish item match';
    }
  }

  if (breakdown.text_understanding.similarity !== null) {
    breakdown.text_understanding.points = Number((breakdown.text_understanding.similarity * weights.text_understanding).toFixed(2));
  }
  if (breakdown.visual_similarity.similarity !== null) {
    breakdown.visual_similarity.points = Number((breakdown.visual_similarity.similarity * weights.visual_similarity).toFixed(2));
  }

  // Re-aggregate matched / missing / conflicting lists cleanly
  const matchedAttributes = [];
  const missingAttributes = [];
  const conflictingAttributes = [...(baseResult.conflictingAttributes || [])];

  if (breakdown.category.similarity === 1) matchedAttributes.push('Category');
  if (breakdown.item_name.similarity === null) missingAttributes.push('Item Name');
  else if (breakdown.item_name.similarity >= 0.50) matchedAttributes.push('Item Name');

  if (breakdown.brand.similarity === null) missingAttributes.push('Brand');
  else if (breakdown.brand.similarity >= 0.75) matchedAttributes.push('Brand');

  if (breakdown.model.similarity === null) missingAttributes.push('Model');
  else if (breakdown.model.similarity >= 0.65) matchedAttributes.push('Model');

  if (breakdown.color.similarity === null) missingAttributes.push('Color');
  else if (breakdown.color.similarity >= 0.75) {
    matchedAttributes.push('Color');
    // Remove false cross-script color conflict if trilingual matched
    const idx = conflictingAttributes.findIndex((c) => c.startsWith('Color '));
    if (idx !== -1) conflictingAttributes.splice(idx, 1);
  }

  if (breakdown.text_understanding.similarity === null) missingAttributes.push('Description');
  else if (breakdown.text_understanding.similarity >= 0.45) {
    matchedAttributes.push(
      textSim && textSim.method === 'neural_hybrid'
        ? 'Semantic Description'
        : 'Multilingual Description'
    );
  }

  if (breakdown.location.similarity !== null && breakdown.location.similarity >= 0.65) {
    matchedAttributes.push(`Location (${breakdown.location.detail || 'nearby'})`);
  }
  if (breakdown.date_time.similarity === null) missingAttributes.push('Date & Time');
  else if (breakdown.date_time.similarity >= 0.60) {
    matchedAttributes.push(`Date & Time (${breakdown.date_time.detail || 'close dates'})`);
  }

  if (breakdown.unique_characteristics.similarity === null) missingAttributes.push('Unique Characteristics');
  else if (breakdown.unique_characteristics.similarity >= 0.25) matchedAttributes.push('Unique Characteristics');

  if (breakdown.visual_similarity.similarity !== null) {
    if (visualComp && visualComp.reusedPhotoDetected) {
      matchedAttributes.push('Visual Features (Near-Duplicate Photo)');
    } else if (breakdown.visual_similarity.similarity >= 0.55) {
      matchedAttributes.push('Visual Features');
    }
  }

  // Compute weighted score normalizing over AVAILABLE signals (missing optional fields & missing photos are neutral!)
  let earnedPoints = 0;
  let availableWeight = 0;
  let coreTotalWeight = 0;
  for (const [key, w] of Object.entries(weights)) {
    // Visual similarity only counts toward denominator when BOTH reports have comparable public images
    if (key === 'visual_similarity' && breakdown[key].similarity === null) continue;
    coreTotalWeight += w;
    if (breakdown[key].similarity !== null) {
      earnedPoints += breakdown[key].points;
      availableWeight += w;
    }
  }

  const rawPct = coreTotalWeight > 0 ? (earnedPoints / coreTotalWeight) * 100 : 0;
  const normPct = availableWeight > 0 ? (earnedPoints / availableWeight) * 100 : 0;
  let finalScore = availableWeight > 0 ? rawPct * 0.60 + normPct * 0.40 : 0;

  // Apply explicit contradiction penalties
  const sameCategory = Number(lost.category_id) === Number(found.category_id);
  if (!sameCategory) finalScore = Math.min(finalScore, 20);
  if (conflictingAttributes.some((c) => c.startsWith('Date ('))) {
    finalScore = Math.max(0, finalScore - 20);
  }
  if (breakdown.brand.similarity !== null && breakdown.brand.similarity < 0.25 && sameCategory) {
    finalScore = Math.max(0, finalScore - 10);
  }

  finalScore = Number(Math.max(0, Math.min(100, finalScore)).toFixed(2));

  const semanticScore = textSim && textSim.semanticScore !== null
    ? Number((textSim.semanticScore * 100).toFixed(2))
    : (textSim && textSim.score !== null ? Number((textSim.score * 100).toFixed(2)) : null);

  const visualScore = breakdown.visual_similarity.similarity !== null
    ? Number((breakdown.visual_similarity.similarity * 100).toFixed(2))
    : null;

  let matchingEngineMode = 'local_multilingual_hybrid';
  if (textSim && textSim.method === 'neural_hybrid' && visualComp && visualComp.available) {
    matchingEngineMode = 'local_neural_multimodal';
  } else if (textSim && textSim.method === 'neural_hybrid') {
    matchingEngineMode = 'local_neural_text';
  } else if (visualComp && visualComp.available) {
    matchingEngineMode = 'local_visual_hybrid';
  }

  const readableMatched = matchedAttributes.map((a) =>
    a.replace(/\s*\([^)]*\)/g, '').toLowerCase()
  );
  const explanationText = buildMatchExplanation({
    matchedSignals: Array.from(new Set(readableMatched)),
    conflictingSignals: conflictingAttributes,
    semanticInfo: textSim,
    visualInfo: visualComp,
    engineMode: matchingEngineMode
  });

  return {
    matchScore: finalScore,
    semanticScore,
    visualScore,
    attributeScores: breakdown,
    matchedAttributes,
    missingAttributes,
    conflictingAttributes,
    explanationText,
    matchingEngineMode
  };
}

/**
 * Fetches a report with its public item fields (never includes private_item_details).
 */
async function loadPublicReportRow(reportType, reportId) {
  const isLost = reportType === 'lost';
  const table = isLost ? 'lost_reports' : 'found_reports';
  const extraCols = isLost ? 'i.unique_characteristics' : 'NULL AS unique_characteristics';
  return db.queryOne(
    `SELECT r.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, ${extraCols}
     FROM ${table} r
     JOIN items i ON r.item_id = i.id
     WHERE r.id = ? AND r.deleted_at IS NULL`,
    [reportId]
  );
}

/**
 * Indexes all local AI derived artifacts for a Lost or Found report:
 * - Normalized multilingual text + extracted structured attributes + category prediction
 * - Cached local ONNX text embedding (if model installed & enabled)
 * - Cached 64-bit DCT pHashes for eligible public images (NEVER private/sensitive images)
 * - Cached local CLIP visual embeddings for eligible public images (if model installed & enabled)
 * - Opt-in local OCR for eligible non-sensitive public images (only if enabled in Admin settings)
 */
async function indexReportAiArtifacts(reportType, reportId, { includeVisualEmbeddings = true, includeOcr = true } = {}) {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled) {
    return { skipped: true, reason: 'local_ai_disabled' };
  }

  const report = await loadPublicReportRow(reportType, reportId);
  if (!report) {
    return { skipped: true, reason: 'report_not_found' };
  }

  const publicText = textMatching.buildPublicReportText(report);
  const contentHash = textMatching.computeContentHash(textMatching.buildEmbeddingText(publicText));
  const extracted = textMatching.extractStructuredAttributes(publicText);
  const catPred = await categoryPredictionService.predictCategory({
    itemName: report.item_name,
    brand: report.brand,
    description: report.description,
    useSemantic: false
  });

  // 1. Optional OCR on first eligible non-sensitive public image ONLY when OCR is enabled
  let ocrStatus = cfg.ocrEnabled ? 'not_run' : 'skipped_disabled';
  let ocrTextEncrypted = null;
  if (includeOcr && cfg.ocrEnabled) {
    const [images] = await db.query(
      `SELECT id, item_id, report_type, report_id, filename, original_name, storage_zone, is_sensitive
       FROM item_images
       WHERE report_type = ? AND report_id = ?
       ORDER BY id ASC`,
      [reportType, reportId]
    );
    const eligibleImg = images.find((img) => ocrService.isEligibleForOcr(img).eligible);
    if (eligibleImg) {
      const absPath = imageHashService.resolvePublicImageAbsolutePath(eligibleImg.filename);
      const ocrRes = await ocrService.extractTextFromPublicImage(absPath, {
        originalName: eligibleImg.original_name,
        storageZone: eligibleImg.storage_zone,
        isSensitive: Boolean(eligibleImg.is_sensitive)
      });
      ocrStatus = ocrRes.status;
      if (ocrRes.status === 'completed' && ocrRes.text) {
        ocrTextEncrypted = privacyService.encryptText(ocrRes.text);
      }
    } else if (images.length > 0) {
      ocrStatus = 'skipped_private';
    }
  }

  // Upsert `report_ai_attributes`
  const existingAttr = await db.queryOne(
    'SELECT id FROM report_ai_attributes WHERE report_type = ? AND report_id = ?',
    [reportType, reportId]
  );
  if (existingAttr) {
    await db.execute(
      `UPDATE report_ai_attributes
       SET normalized_text = ?, detected_language = ?, extracted_attributes_json = ?,
           predicted_category_id = ?, predicted_category_confidence = ?,
           ocr_text_encrypted = ?, ocr_status = ?, content_hash = ?, updated_at = NOW()
       WHERE id = ?`,
      [
        textMatching.normalizeMultilingualText(publicText),
        extracted.language,
        JSON.stringify(extracted),
        catPred.suggestedCategory ? catPred.suggestedCategory.id : null,
        catPred.confidence || null,
        ocrTextEncrypted,
        ocrStatus,
        contentHash,
        existingAttr.id
      ]
    );
  } else {
    await db.execute(
      `INSERT INTO report_ai_attributes
       (report_type, report_id, item_id, normalized_text, detected_language, extracted_attributes_json,
        predicted_category_id, predicted_category_confidence, ocr_text_encrypted, ocr_status, content_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reportType,
        reportId,
        report.item_id,
        textMatching.normalizeMultilingualText(publicText),
        extracted.language,
        JSON.stringify(extracted),
        catPred.suggestedCategory ? catPred.suggestedCategory.id : null,
        catPred.confidence || null,
        ocrTextEncrypted,
        ocrStatus,
        contentHash
      ]
    );
  }

  // 2. Text embedding (local ONNX if installed; cached by contentHash)
  const textEmb = cfg.semanticTextEnabled
    ? await textMatching.getOrComputeReportTextEmbedding(reportType, report)
    : { available: false, reason: 'disabled' };

  // 3. Perceptual hashes for eligible public images (always fast local Sharp DCT pHash)
  const hashRes = cfg.imageSimilarityEnabled
    ? await imageHashService.indexReportImageHashes(reportType, reportId)
    : { processed: 0, skipped: 0, hashes: [] };

  // 4. Optional CLIP visual embeddings for eligible public images
  const visualRes = (includeVisualEmbeddings && cfg.imageSimilarityEnabled && cfg.visualEmbeddingEnabled)
    ? await imageMatchingService.indexReportVisualEmbeddings(reportType, reportId)
    : { processed: 0, skipped: 0, available: false };

  return {
    skipped: false,
    reportType,
    reportId,
    language: extracted.language,
    predictedCategory: catPred.suggestedCategory,
    textEmbeddingAvailable: Boolean(textEmb.available),
    textEmbeddingCached: Boolean(textEmb.cached),
    phashCount: hashRes.processed,
    visualEmbeddingCount: visualRes.processed,
    ocrStatus
  };
}

/**
 * Deletes all derived AI artifacts (embeddings, pHashes, attributes/OCR) for a report
 * when a report is soft-deleted or purged, upholding OCR/data retention rules.
 */
async function purgeReportAiArtifacts(reportType, reportId) {
  await db.execute('DELETE FROM report_ai_embeddings WHERE report_type = ? AND report_id = ?', [reportType, reportId]);
  await db.execute('DELETE FROM report_image_hashes WHERE report_type = ? AND report_id = ?', [reportType, reportId]);
  await db.execute('DELETE FROM report_ai_attributes WHERE report_type = ? AND report_id = ?', [reportType, reportId]);
}

/**
 * Clears ALL derived AI caches safely (embeddings, pHashes, extracted attributes).
 * Never touches user accounts, reports, claims, or real matches.
 */
async function clearAllDerivedAiCaches() {
  const embDel = await db.execute('DELETE FROM report_ai_embeddings');
  const hashDel = await db.execute('DELETE FROM report_image_hashes');
  const attrDel = await db.execute('DELETE FROM report_ai_attributes');
  categoryPredictionService.clearCategoryPrototypeCache();
  return {
    embeddingsCleared: embDel.affectedRows || 0,
    imageHashesCleared: hashDel.affectedRows || 0,
    attributesCleared: attrDel.affectedRows || 0
  };
}

/**
 * Rebuilds missing or outdated AI embeddings & pHashes for active public reports in bounded batches.
 */
async function rebuildMissingEmbeddings({ limitPerType = 100 } = {}) {
  const safeLimit = Math.max(1, Math.min(300, parseInt(limitPerType, 10) || 100));
  const [lostRows] = await db.query(
    `SELECT id FROM lost_reports WHERE deleted_at IS NULL AND report_status IN ('published','matched','under_verification')
     ORDER BY id DESC LIMIT ${safeLimit}`
  );
  const [foundRows] = await db.query(
    `SELECT id FROM found_reports WHERE deleted_at IS NULL AND report_status IN ('published','matched','under_verification')
     ORDER BY id DESC LIMIT ${safeLimit}`
  );

  let processedLost = 0;
  let processedFound = 0;
  let textEmbeddingsBuilt = 0;
  let phashesBuilt = 0;
  let visualEmbeddingsBuilt = 0;

  for (const r of lostRows) {
    const res = await indexReportAiArtifacts('lost', r.id, { includeOcr: false });
    if (!res.skipped) {
      processedLost += 1;
      if (res.textEmbeddingAvailable) textEmbeddingsBuilt += 1;
      phashesBuilt += res.phashCount || 0;
      visualEmbeddingsBuilt += res.visualEmbeddingCount || 0;
    }
  }
  for (const r of foundRows) {
    const res = await indexReportAiArtifacts('found', r.id, { includeOcr: false });
    if (!res.skipped) {
      processedFound += 1;
      if (res.textEmbeddingAvailable) textEmbeddingsBuilt += 1;
      phashesBuilt += res.phashCount || 0;
      visualEmbeddingsBuilt += res.visualEmbeddingCount || 0;
    }
  }

  return {
    processedLost,
    processedFound,
    textEmbeddingsBuilt,
    phashesBuilt,
    visualEmbeddingsBuilt
  };
}

/**
 * Registers background job handlers on the bounded local job queue.
 */
function registerQueueHandlers(matchingServiceRef) {
  jobQueue.registerHandler('process_report', async (job) => {
    await indexReportAiArtifacts(job.reportType, job.reportId, {
      includeVisualEmbeddings: true,
      includeOcr: true
    });
    if (matchingServiceRef && typeof matchingServiceRef.evaluateMatchesForReport === 'function') {
      await matchingServiceRef.evaluateMatchesForReport(job.reportType, job.reportId, {
        notify: Boolean(job.payload && job.payload.notify)
      });
    }
  });

  jobQueue.registerHandler('recompute_matches', async (job) => {
    if (matchingServiceRef && typeof matchingServiceRef.evaluateMatchesForReport === 'function') {
      await matchingServiceRef.evaluateMatchesForReport(job.reportType, job.reportId, {
        notify: Boolean(job.payload && job.payload.notify)
      });
    }
  });

  jobQueue.registerHandler('rebuild_embeddings', async (job) => {
    await rebuildMissingEmbeddings({ limitPerType: (job.payload && job.payload.limitPerType) || 100 });
  });
}

module.exports = {
  buildMatchExplanation,
  calculateUnifiedMatch,
  indexReportAiArtifacts,
  purgeReportAiArtifacts,
  clearAllDerivedAiCaches,
  rebuildMissingEmbeddings,
  registerQueueHandlers
};
