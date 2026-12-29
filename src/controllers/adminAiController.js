'use strict';

const db = require('../config/database');
const aiConfig = require('../config/ai');
const { setFlash } = require('../middleware/auth');
const auditService = require('../services/auditService');
const modelManager = require('../services/ai/modelManager');
const aiOrchestrator = require('../services/ai/aiMatchingOrchestrator');
const matchingService = require('../services/matchingService');
const { jobQueue } = require('../services/ai/jobQueueService');

async function upsertPlatformSetting(key, value, userId, description = null) {
  const existing = await db.queryOne('SELECT id FROM platform_settings WHERE setting_key = ?', [key]);
  if (existing) {
    await db.execute(
      'UPDATE platform_settings SET setting_value = ?, updated_by = ? WHERE setting_key = ?',
      [String(value), userId, key]
    );
  } else {
    await db.execute(
      'INSERT INTO platform_settings (setting_key, setting_value, description, updated_by) VALUES (?, ?, ?, ?)',
      [key, String(value), description, userId]
    );
  }
}

async function getAdminAiPage(req, res, next) {
  try {
    const health = await modelManager.getSystemHealthSummary();
    const queueStats = await jobQueue.getStats();

    const textEmbCount = Number((await db.queryOne("SELECT COUNT(*) AS c FROM report_ai_embeddings WHERE embedding_type = 'text'"))?.c || 0);
    const imageEmbCount = Number((await db.queryOne("SELECT COUNT(*) AS c FROM report_ai_embeddings WHERE embedding_type = 'image'"))?.c || 0);
    const phashCount = Number((await db.queryOne('SELECT COUNT(*) AS c FROM report_image_hashes'))?.c || 0);
    const attrCount = Number((await db.queryOne('SELECT COUNT(*) AS c FROM report_ai_attributes'))?.c || 0);
    const activeReportCount =
      Number((await db.queryOne("SELECT COUNT(*) AS c FROM lost_reports WHERE deleted_at IS NULL AND report_status IN ('published','matched','under_verification')"))?.c || 0) +
      Number((await db.queryOne("SELECT COUNT(*) AS c FROM found_reports WHERE deleted_at IS NULL AND report_status IN ('published','matched','under_verification')"))?.c || 0);

    // Real AI Insights & Explainability Metrics from stored DB records
    const [bandRows] = await db.query(
      'SELECT match_classification, COUNT(*) AS cnt FROM matches GROUP BY match_classification'
    );
    const matchBands = { strong_match: 0, possible_match: 0, low_confidence: 0, below_threshold: 0 };
    let totalMatchesEvaluated = 0;
    for (const r of bandRows) {
      matchBands[r.match_classification] = Number(r.cnt || 0);
      totalMatchesEvaluated += Number(r.cnt || 0);
    }
    const matchNotificationCount = Number((await db.queryOne("SELECT COUNT(*) AS c FROM notifications WHERE type = 'possible_match'"))?.c || 0);
    const [recentMatches] = await db.query(
      `SELECT m.id, m.match_score, m.match_classification, m.semantic_score, m.visual_score,
              m.explanation_text, m.matching_engine_mode, m.notified_at,
              lr.case_id AS lost_case_id, li.item_name AS lost_item_name,
              fr.case_id AS found_case_id, fi.item_name AS found_item_name
       FROM matches m
       JOIN lost_reports lr ON m.lost_report_id = lr.id
       JOIN items li ON lr.item_id = li.id
       JOIN found_reports fr ON m.found_report_id = fr.id
       JOIN items fi ON fr.item_id = fi.id
       ORDER BY m.updated_at DESC, m.id DESC LIMIT 12`
    );

    return res.render('admin/ai', {
      title: 'Local AI Engine & Insights — Admin',
      activeTab: 'ai',
      health,
      queueStats,
      cacheStats: {
        textEmbCount,
        imageEmbCount,
        phashCount,
        attrCount,
        activeReportCount
      },
      aiInsights: {
        totalMatchesEvaluated,
        matchBands,
        matchNotificationCount,
        recentMatches
      }
    });
  } catch (err) {
    return next(err);
  }
}

async function updateAdminAiSettings(req, res, next) {
  try {
    const localEnabled = req.body.ai_local_enabled === 'true' || req.body.ai_local_enabled === 'on' ? 'true' : 'false';
    const semanticEnabled = req.body.ai_semantic_text_enabled === 'true' || req.body.ai_semantic_text_enabled === 'on' ? 'true' : 'false';
    const imageSimEnabled = req.body.ai_image_similarity_enabled === 'true' || req.body.ai_image_similarity_enabled === 'on' ? 'true' : 'false';
    const visualEmbEnabled = req.body.ai_visual_embedding_enabled === 'true' || req.body.ai_visual_embedding_enabled === 'on' ? 'true' : 'false';
    const ocrEnabled = req.body.ai_ocr_enabled === 'true' || req.body.ai_ocr_enabled === 'on' ? 'true' : 'false';
    const ocrBenEnabled = req.body.ai_ocr_allow_bengali === 'true' || req.body.ai_ocr_allow_bengali === 'on' ? 'true' : 'false';

    // Strictly validate local model paths against path traversal / escapes outside approved directory
    let safeTextPath;
    let safeImagePath;
    let safeOcrPath;
    try {
      safeTextPath = aiConfig.resolveSafeModelPath(req.body.ai_text_model_path).relativePath;
      safeImagePath = aiConfig.resolveSafeModelPath(req.body.ai_image_model_path).relativePath;
      safeOcrPath = aiConfig.resolveSafeModelPath(req.body.ai_ocr_lang_path).relativePath;
    } catch (pathErr) {
      await auditService.logAudit({
        actorId: req.user.id,
        action: 'admin.ai.settings.rejected',
        entityType: 'ai_settings',
        req,
        status: 'failure',
        reason: pathErr.message
      });
      setFlash(req, 'danger', `Invalid local model path rejected: ${pathErr.message}`);
      return res.redirect('/admin/ai');
    }

    await upsertPlatformSetting('ai_local_enabled', localEnabled, req.user.id);
    await upsertPlatformSetting('ai_semantic_text_enabled', semanticEnabled, req.user.id);
    await upsertPlatformSetting('ai_image_similarity_enabled', imageSimEnabled, req.user.id);
    await upsertPlatformSetting('ai_visual_embedding_enabled', visualEmbEnabled, req.user.id);
    await upsertPlatformSetting('ai_ocr_enabled', ocrEnabled, req.user.id);
    await upsertPlatformSetting('ai_ocr_allow_bengali', ocrBenEnabled, req.user.id);
    await upsertPlatformSetting('ai_text_model_path', safeTextPath, req.user.id);
    await upsertPlatformSetting('ai_image_model_path', safeImagePath, req.user.id);
    await upsertPlatformSetting('ai_ocr_lang_path', safeOcrPath, req.user.id);

    aiConfig.invalidateAiConfigCache();
    // Unload resident models if local AI was turned off to immediately free RAM
    if (localEnabled === 'false') {
      await modelManager.unloadAllModels();
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.ai.settings.update',
      entityType: 'ai_settings',
      req,
      details: {
        ai_local_enabled: localEnabled,
        ai_semantic_text_enabled: semanticEnabled,
        ai_image_similarity_enabled: imageSimEnabled,
        ai_visual_embedding_enabled: visualEmbEnabled,
        ai_ocr_enabled: ocrEnabled,
        ai_ocr_allow_bengali: ocrBenEnabled,
        ai_text_model_path: safeTextPath,
        ai_image_model_path: safeImagePath,
        ai_ocr_lang_path: safeOcrPath
      }
    });

    setFlash(req, 'success', 'Local AI engine settings saved safely.');
    return res.redirect('/admin/ai');
  } catch (err) {
    return next(err);
  }
}

async function postRebuildEmbeddings(req, res, next) {
  try {
    const syncMode = req.body.mode === 'sync';
    const limitPerType = Math.max(5, Math.min(200, parseInt(req.body.limit_per_type || '50', 10) || 50));

    if (syncMode) {
      const summary = await aiOrchestrator.rebuildMissingEmbeddings({ limitPerType });
      await auditService.logAudit({
        actorId: req.user.id,
        action: 'admin.ai.rebuild_embeddings',
        entityType: 'ai_cache',
        req,
        details: { mode: 'sync', ...summary }
      });
      setFlash(
        req,
        'success',
        `Rebuilt local AI artifacts for ${summary.processedLost} lost and ${summary.processedFound} found reports (${summary.textEmbeddingsBuilt} text embeddings, ${summary.phashesBuilt} image pHashes, ${summary.visualEmbeddingsBuilt} visual embeddings).`
      );
      return res.redirect('/admin/ai');
    }

    const enq = await jobQueue.enqueue({
      jobKey: `rebuild_embeddings:${Date.now().toString().slice(0, -4)}`,
      jobType: 'rebuild_embeddings',
      payload: { limitPerType, requestedBy: req.user.id }
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.ai.rebuild_embeddings.enqueue',
      entityType: 'ai_job',
      entityId: enq.jobId || null,
      req,
      details: { limitPerType, enqueued: enq.enqueued, deduplicated: enq.deduplicated }
    });

    if (enq.deduplicated) {
      setFlash(req, 'info', 'An embedding rebuild job is already queued or running.');
    } else if (!enq.enqueued) {
      setFlash(req, 'warning', `Could not enqueue rebuild job (${enq.reason}).`);
    } else {
      setFlash(req, 'success', `Local AI rebuild job #${enq.jobId} queued (processing up to ${limitPerType} reports per type in background).`);
    }
    return res.redirect('/admin/ai');
  } catch (err) {
    return next(err);
  }
}

async function postClearAiCaches(req, res, next) {
  try {
    const summary = await aiOrchestrator.clearAllDerivedAiCaches();
    await modelManager.unloadAllModels();
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.ai.clear_caches',
      entityType: 'ai_cache',
      req,
      details: summary
    });
    setFlash(
      req,
      'success',
      `Cleared derived AI caches (${summary.embeddingsCleared} embeddings, ${summary.imageHashesCleared} pHashes, ${summary.attributesCleared} attributes). Real reports, users, and claims were untouched.`
    );
    return res.redirect('/admin/ai');
  } catch (err) {
    return next(err);
  }
}

async function postRefreshHealth(req, res, next) {
  try {
    aiConfig.invalidateAiConfigCache();
    await modelManager.inspectLocalModels();
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.ai.health_check',
      entityType: 'ai_model_registry',
      req
    });
    setFlash(req, 'info', 'Local AI model health inspection refreshed.');
    return res.redirect('/admin/ai');
  } catch (err) {
    return next(err);
  }
}

async function postReprocessMatches(req, res, next) {
  try {
    const limit = Math.max(5, Math.min(200, parseInt(req.body.limit || '80', 10) || 80));
    const summary = await matchingService.reprocessAllActiveMatches({ limit, notify: true });
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.ai.reprocess_matches',
      entityType: 'matches',
      req,
      details: summary
    });
    setFlash(
      req,
      'success',
      `Reprocessed ${summary.evaluatedReports} active lost reports (${summary.matchesTouched} match pairs updated, ${summary.newNotifications} new deduplicated notifications sent).`
    );
    return res.redirect('/admin/ai');
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getAdminAiPage,
  updateAdminAiSettings,
  postRebuildEmbeddings,
  postReprocessMatches,
  postClearAiCaches,
  postRefreshHealth
};
