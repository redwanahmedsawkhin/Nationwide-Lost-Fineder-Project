'use strict';

const db = require('../config/database');
const notificationService = require('./notificationService');

async function getExpiryDays() {
  const row = await db.queryOne("SELECT setting_value FROM platform_settings WHERE setting_key = 'report_expiry_days'");
  const parsed = parseInt(row?.setting_value || '90', 10);
  return Number.isFinite(parsed) && parsed >= 7 && parsed <= 730 ? parsed : 90;
}

function computeExpiryTimestamp(days = 90) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Appends a structured lifecycle event to `report_events`.
 * visibility: 'public' | 'owner_admin' | 'admin_only'
 */
async function recordReportEvent({ reportType, reportId, eventType, title, description = null, actorId = null, visibility = 'public' }) {
  if (!reportType || !reportId || !eventType || !title) return null;
  try {
    const res = await db.execute(
      `INSERT INTO report_events (report_type, report_id, event_type, title, description, actor_id, visibility)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [reportType, reportId, eventType, String(title).slice(0, 180), description ? String(description).slice(0, 1000) : null, actorId || null, visibility]
    );
    return res.insertId;
  } catch (_) {
    return null;
  }
}

/**
 * Returns a role-filtered timeline for a Lost or Found report.
 * Synthesizes baseline creation event if report_events has no rows yet for legacy reports.
 */
async function getReportTimeline(reportType, reportId, { isOwner = false, isAdmin = false, createdAt = null, caseId = null, reportStatus = null } = {}) {
  const allowedVis = ['public'];
  if (isOwner || isAdmin) allowedVis.push('owner_admin');
  if (isAdmin) allowedVis.push('admin_only');
  const ph = allowedVis.map(() => '?').join(',');

  let rows = [];
  try {
    const [evRows] = await db.query(
      `SELECT re.id, re.event_type, re.title, re.description, re.visibility, re.created_at,
              u.full_name AS actor_name
       FROM report_events re
       LEFT JOIN users u ON re.actor_id = u.id
       WHERE re.report_type = ? AND re.report_id = ? AND re.visibility IN (${ph})
       ORDER BY re.created_at ASC, re.id ASC`,
      [reportType, reportId, ...allowedVis]
    );
    rows = evRows;
  } catch (_) {
    rows = [];
  }

  // Ensure legacy reports always show their creation event on the timeline
  const hasCreated = rows.some((r) => r.event_type === 'report_created');
  if (!hasCreated && createdAt) {
    rows.unshift({
      id: 0,
      event_type: 'report_created',
      title: `${reportType === 'lost' ? 'Lost' : 'Found'} report published`,
      description: caseId ? `Case ${caseId} recorded on LostFinder Bangladesh.` : null,
      visibility: 'public',
      created_at: createdAt,
      actor_name: null
    });
  }

  if (reportStatus === 'recovered' && !rows.some((r) => r.event_type === 'recovery_completed')) {
    rows.push({
      id: -1,
      event_type: 'recovery_completed',
      title: 'Recovery completed',
      description: 'Item verified and marked as recovered.',
      visibility: 'public',
      created_at: createdAt,
      actor_name: null
    });
  }

  return rows;
}

/**
 * Checks whether a report currently has an active claim or handover that MUST NOT be archived.
 */
async function hasActiveClaimOrHandover(reportType, reportId) {
  const col = reportType === 'lost' ? 'lost_report_id' : 'found_report_id';
  const activeClaim = await db.queryOne(
    `SELECT id FROM claims
     WHERE ${col} = ?
       AND claim_status IN ('pending','under_review','more_info_required','accepted','approved','disputed')
     LIMIT 1`,
    [reportId]
  );
  if (activeClaim) return true;

  const activeHandover = await db.queryOne(
    `SELECT hr.id FROM handover_records hr
     JOIN claims cl ON hr.claim_id = cl.id
     WHERE cl.${col} = ?
       AND hr.status IN ('scheduled','partially_confirmed')
     LIMIT 1`,
    [reportId]
  );
  return Boolean(activeHandover);
}

/**
 * Archives expired inactive Lost & Found reports instead of deleting them.
 * Explicitly skips any report with an active claim or handover.
 */
async function archiveExpiredReports({ dryRun = false } = {}) {
  const expiryDays = await getExpiryDays();
  const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const cutoffSql = new Date(Date.now() - expiryDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

  let archivedCount = 0;
  let skippedActiveCount = 0;

  for (const reportType of ['lost', 'found']) {
    const table = reportType === 'lost' ? 'lost_reports' : 'found_reports';
    const [candidates] = await db.query(
      `SELECT id, case_id, user_id, report_status, expires_at, created_at
       FROM ${table}
       WHERE deleted_at IS NULL
         AND archived_at IS NULL
         AND report_status IN ('published','matched')
         AND (
           (expires_at IS NOT NULL AND expires_at <= ?)
           OR (expires_at IS NULL AND created_at <= ?)
         )
       LIMIT 100`,
      [nowSql, cutoffSql]
    );

    for (const rep of candidates) {
      const protectedActive = await hasActiveClaimOrHandover(reportType, rep.id);
      if (protectedActive) {
        skippedActiveCount += 1;
        continue;
      }
      if (!dryRun) {
        await db.execute(
          `UPDATE ${table} SET report_status = 'closed', archived_at = NOW() WHERE id = ?`,
          [rep.id]
        );
        await recordReportEvent({
          reportType,
          reportId: rep.id,
          eventType: 'report_archived',
          title: 'Report archived after expiry window',
          description: `Archived automatically after ${expiryDays} days of inactivity. Owners can reactivate anytime.`,
          visibility: 'owner_admin'
        });
        await notificationService.createNotification({
          userId: rep.user_id,
          type: 'system',
          title: `Report ${rep.case_id} Archived`,
          message: `Your ${reportType} report (${rep.case_id}) was archived after ${expiryDays} days of inactivity. You may reactivate it from the report page if still needed.`,
          linkUrl: `/${reportType}/${rep.id}`
        });
      }
      archivedCount += 1;
    }
  }

  return { expiryDays, archivedCount, skippedActiveCount, dryRun };
}

async function reactivateReport({ reportType, reportId, actorId }) {
  const table = reportType === 'lost' ? 'lost_reports' : 'found_reports';
  const expiryDays = await getExpiryDays();
  const nextExpiry = computeExpiryTimestamp(expiryDays);

  await db.execute(
    `UPDATE ${table}
     SET report_status = 'published', archived_at = NULL, expires_at = ?
     WHERE id = ? AND deleted_at IS NULL`,
    [nextExpiry, reportId]
  );

  await recordReportEvent({
    reportType,
    reportId,
    eventType: 'report_reactivated',
    title: 'Report reactivated',
    description: `Report restored to active listings (valid for ${expiryDays} days).`,
    actorId,
    visibility: 'owner_admin'
  });

  return { expiresAt: nextExpiry };
}

module.exports = {
  getExpiryDays,
  computeExpiryTimestamp,
  recordReportEvent,
  getReportTimeline,
  hasActiveClaimOrHandover,
  archiveExpiredReports,
  reactivateReport
};
