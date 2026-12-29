'use strict';

const db = require('../config/database');

/**
 * Explainable, strictly rule-based suspicious activity checks.
 * NOTE: This is a deterministic rule-based review/warning mechanism — NOT machine learning,
 * and NEVER automatically bans or accuses any user. Every flag requires human moderator review.
 */

async function createFlagIfAbsent({ entityType, entityId, userId, flagType, severity, details }) {
  const existing = await db.queryOne(
    `SELECT id FROM fraud_flags
     WHERE entity_type = ? AND entity_id = ? AND flag_type = ? AND status IN ('open','reviewed')`,
    [entityType, entityId, flagType]
  );
  if (existing) return null;

  const res = await db.execute(
    `INSERT INTO fraud_flags (entity_type, entity_id, user_id, flag_type, severity, details, ai_generated, status)
     VALUES (?, ?, ?, ?, ?, ?, 0, 'open')`,
    [entityType, entityId, userId, flagType, severity, details]
  );
  return res.insertId;
}

/**
 * Checks rule-based claim patterns:
 * - Multiple rejected claims by the same user (3+ rejected claims)
 * - Rapid claim burst (4+ claims created within the last 24 hours)
 */
async function evaluateClaimActivity({ claimId, userId }) {
  const flags = [];
  if (!userId || !claimId) return flags;

  const rejectedRow = await db.queryOne(
    "SELECT COUNT(*) AS c FROM claims WHERE claimant_id = ? AND claim_status = 'rejected'",
    [userId]
  );
  const rejectedCount = Number(rejectedRow?.c || 0);
  if (rejectedCount >= 3) {
    const id = await createFlagIfAbsent({
      entityType: 'claim',
      entityId: claimId,
      userId,
      flagType: 'repeated_rejected_claims',
      severity: 'medium',
      details: `[Rule-based review warning] User has ${rejectedCount} previously rejected claims. Manual moderator verification recommended.`
    });
    if (id) flags.push({ id, flagType: 'repeated_rejected_claims' });
  }

  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const recentRow = await db.queryOne(
    'SELECT COUNT(*) AS c FROM claims WHERE claimant_id = ? AND created_at >= ?',
    [userId, dayAgo]
  );
  const recentCount = Number(recentRow?.c || 0);
  if (recentCount >= 4) {
    const id = await createFlagIfAbsent({
      entityType: 'claim',
      entityId: claimId,
      userId,
      flagType: 'high_claim_frequency',
      severity: 'medium',
      details: `[Rule-based review warning] User submitted ${recentCount} claims within 24 hours. Please verify legitimacy manually.`
    });
    if (id) flags.push({ id, flagType: 'high_claim_frequency' });
  }

  return flags;
}

/**
 * Checks rule-based report patterns:
 * - Duplicate image perceptual hash (Hamming 0) reused by the same user across 3+ distinct reports
 * - Rapid report creation burst (5+ reports in 24 hours)
 */
async function evaluateReportActivity({ reportType, reportId, userId }) {
  const flags = [];
  if (!userId || !reportId) return flags;

  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const lostRecent = Number((await db.queryOne('SELECT COUNT(*) AS c FROM lost_reports WHERE user_id = ? AND deleted_at IS NULL AND created_at >= ?', [userId, dayAgo]))?.c || 0);
  const foundRecent = Number((await db.queryOne('SELECT COUNT(*) AS c FROM found_reports WHERE user_id = ? AND deleted_at IS NULL AND created_at >= ?', [userId, dayAgo]))?.c || 0);

  if (lostRecent + foundRecent >= 5) {
    const id = await createFlagIfAbsent({
      entityType: `${reportType}_report`,
      entityId: reportId,
      userId,
      flagType: 'abnormal_report_burst',
      severity: 'low',
      details: `[Rule-based review warning] Account posted ${lostRecent + foundRecent} reports in the last 24 hours. Review for potential duplicate or automated submissions.`
    });
    if (id) flags.push({ id, flagType: 'abnormal_report_burst' });
  }

  // Check duplicate exact pHash reuse by the same uploader across 3+ reports
  try {
    const [imgs] = await db.query(
      `SELECT phash_hex FROM item_images
       WHERE report_type = ? AND report_id = ? AND phash_hex IS NOT NULL AND storage_zone = 'public'`,
      [reportType, reportId]
    );
    for (const img of imgs) {
      const reuse = await db.queryOne(
        `SELECT COUNT(DISTINCT CONCAT(report_type, ':', report_id)) AS c
         FROM item_images
         WHERE uploaded_by = ? AND phash_hex = ? AND storage_zone = 'public'`,
        [userId, img.phash_hex]
      );
      if (Number(reuse?.c || 0) >= 3) {
        const id = await createFlagIfAbsent({
          entityType: `${reportType}_report`,
          entityId: reportId,
          userId,
          flagType: 'repeated_image_reuse',
          severity: 'medium',
          details: `[Rule-based review warning] Identical image perceptual hash reused across ${reuse.c} reports by this user. Review manually.`
        });
        if (id) flags.push({ id, flagType: 'repeated_image_reuse' });
        break;
      }
    }
  } catch (_) {
    // SQLite fallback if CONCAT is unsupported
    try {
      const [imgs] = await db.query(
        `SELECT phash_hex FROM item_images
         WHERE report_type = ? AND report_id = ? AND phash_hex IS NOT NULL AND storage_zone = 'public'`,
        [reportType, reportId]
      );
      for (const img of imgs) {
        const [rows] = await db.query(
          `SELECT report_type, report_id FROM item_images
           WHERE uploaded_by = ? AND phash_hex = ? AND storage_zone = 'public'`,
          [userId, img.phash_hex]
        );
        const uniq = new Set(rows.map((r) => `${r.report_type}:${r.report_id}`));
        if (uniq.size >= 3) {
          const id = await createFlagIfAbsent({
            entityType: `${reportType}_report`,
            entityId: reportId,
            userId,
            flagType: 'repeated_image_reuse',
            severity: 'medium',
            details: `[Rule-based review warning] Identical image perceptual hash reused across ${uniq.size} reports by this user. Review manually.`
          });
          if (id) flags.push({ id, flagType: 'repeated_image_reuse' });
          break;
        }
      }
    } catch (_) { /* ignore */ }
  }

  return flags;
}

module.exports = {
  evaluateClaimActivity,
  evaluateReportActivity
};
