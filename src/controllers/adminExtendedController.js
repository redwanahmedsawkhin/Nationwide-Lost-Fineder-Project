'use strict';

const db = require('../config/database');
const { setFlash } = require('../middleware/auth');
const auditService = require('../services/auditService');
const backupAdminService = require('../services/backupAdminService');
const csvExport = require('../services/csvExportService');
const pdfExport = require('../services/pdfExportService');
const reportLifecycle = require('../services/reportLifecycleService');
const contributionService = require('../services/contributionService');

/**
 * Computes real, database-backed analytics metrics with optional date-range window (`days`: 30|90|365|all).
 */
async function computeAdminAnalytics(daysParam = 'all') {
  const allowedDays = new Set(['30', '90', '365', 'all']);
  const daysKey = allowedDays.has(String(daysParam)) ? String(daysParam) : 'all';
  const sinceSql =
    daysKey === 'all'
      ? null
      : new Date(Date.now() - Number(daysKey) * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

  const dateCond = (col) => (sinceSql ? `AND ${col} >= ?` : '');
  const dateParams = sinceSql ? [sinceSql] : [];

  const totalUsers = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL ${dateCond('created_at')}`, dateParams))?.c || 0);
  const activeUsers = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL AND account_status = 'active' ${dateCond('created_at')}`, dateParams))?.c || 0);
  const totalLost = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM lost_reports WHERE deleted_at IS NULL ${dateCond('created_at')}`, dateParams))?.c || 0);
  const totalFound = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM found_reports WHERE deleted_at IS NULL ${dateCond('created_at')}`, dateParams))?.c || 0);
  const openActiveReports =
    Number((await db.queryOne(`SELECT COUNT(*) AS c FROM lost_reports WHERE deleted_at IS NULL AND report_status IN ('published','under_verification') ${dateCond('created_at')}`, dateParams))?.c || 0) +
    Number((await db.queryOne(`SELECT COUNT(*) AS c FROM found_reports WHERE deleted_at IS NULL AND report_status IN ('published','under_verification') ${dateCond('created_at')}`, dateParams))?.c || 0);
  const matchedReports =
    Number((await db.queryOne(`SELECT COUNT(*) AS c FROM lost_reports WHERE deleted_at IS NULL AND report_status = 'matched' ${dateCond('created_at')}`, dateParams))?.c || 0) +
    Number((await db.queryOne(`SELECT COUNT(*) AS c FROM found_reports WHERE deleted_at IS NULL AND report_status = 'matched' ${dateCond('created_at')}`, dateParams))?.c || 0);
  const totalMatches = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM matches WHERE 1=1 ${dateCond('created_at')}`, dateParams))?.c || 0);
  const pendingReports =
    Number((await db.queryOne("SELECT COUNT(*) AS c FROM lost_reports WHERE report_status = 'pending_review' AND deleted_at IS NULL"))?.c || 0) +
    Number((await db.queryOne("SELECT COUNT(*) AS c FROM found_reports WHERE report_status = 'pending_review' AND deleted_at IS NULL"))?.c || 0);
  const pendingClaims = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM claims WHERE claim_status IN ('pending','under_review','more_info_required','disputed') ${dateCond('created_at')}`, dateParams))?.c || 0);
  const acceptedClaims = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM claims WHERE claim_status IN ('accepted','approved','completed') ${dateCond('created_at')}`, dateParams))?.c || 0);
  const rejectedClaims = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM claims WHERE claim_status = 'rejected' ${dateCond('created_at')}`, dateParams))?.c || 0);
  const totalRecovered = Number((await db.queryOne(`SELECT COUNT(*) AS c FROM recovery_records WHERE 1=1 ${dateCond('recovered_at')}`, dateParams))?.c || 0);
  const openReports = Number((await db.queryOne("SELECT COUNT(*) AS c FROM user_reports WHERE status IN ('open','under_review')"))?.c || 0);
  const openFraudFlags = Number((await db.queryOne("SELECT COUNT(*) AS c FROM fraud_flags WHERE status = 'open'"))?.c || 0);

  const totalReports = totalLost + totalFound;
  const recoveryRatePct = totalReports > 0 ? Math.round((totalRecovered / totalReports) * 1000) / 10 : 0;

  // Average recovery time in hours computed cleanly in JS for both MySQL & SQLite parity
  const [recTimingRows] = await db.query(
    `SELECT rr.recovered_at, COALESCE(lr.created_at, fr.created_at) AS reported_at
     FROM recovery_records rr
     LEFT JOIN lost_reports lr ON rr.lost_report_id = lr.id
     LEFT JOIN found_reports fr ON rr.found_report_id = fr.id
     WHERE 1=1 ${dateCond('rr.recovered_at')}
     LIMIT 500`,
    dateParams
  );
  let avgRecoveryHours = null;
  if (recTimingRows.length > 0) {
    const diffs = recTimingRows
      .map((r) => (new Date(r.recovered_at).getTime() - new Date(r.reported_at).getTime()) / (1000 * 60 * 60))
      .filter((h) => Number.isFinite(h) && h >= 0);
    if (diffs.length > 0) {
      avgRecoveryHours = Math.round((diffs.reduce((a, b) => a + b, 0) / diffs.length) * 10) / 10;
    }
  }

  const [categoryChart] = await db.query(
    `SELECT name, lost_cnt, found_cnt
     FROM (
       SELECT c.name, c.sort_order,
              (SELECT COUNT(*) FROM lost_reports lr JOIN items i ON lr.item_id = i.id WHERE i.category_id = c.id AND lr.deleted_at IS NULL ${dateCond('lr.created_at')}) AS lost_cnt,
              (SELECT COUNT(*) FROM found_reports fr JOIN items i ON fr.item_id = i.id WHERE i.category_id = c.id AND fr.deleted_at IS NULL ${dateCond('fr.created_at')}) AS found_cnt
       FROM categories c WHERE c.is_active = 1
     ) AS cat_stats
     ORDER BY (lost_cnt + found_cnt) DESC, sort_order ASC LIMIT 8`,
    [...dateParams, ...dateParams]
  );

  const [divisionChart] = await db.query(
    `SELECT dv.name,
            (SELECT COUNT(*) FROM lost_reports lr WHERE lr.division_id = dv.id AND lr.deleted_at IS NULL ${dateCond('lr.created_at')}) +
            (SELECT COUNT(*) FROM found_reports fr WHERE fr.division_id = dv.id AND fr.deleted_at IS NULL ${dateCond('fr.created_at')}) AS total_reports
     FROM divisions dv ORDER BY dv.name ASC`,
    [...dateParams, ...dateParams]
  );

  const [districtChart] = await db.query(
    `SELECT name, total_reports
     FROM (
       SELECT ds.name,
              (SELECT COUNT(*) FROM lost_reports lr WHERE lr.district_id = ds.id AND lr.deleted_at IS NULL ${dateCond('lr.created_at')}) +
              (SELECT COUNT(*) FROM found_reports fr WHERE fr.district_id = ds.id AND fr.deleted_at IS NULL ${dateCond('fr.created_at')}) AS total_reports
       FROM districts ds
     ) AS dist_stats
     WHERE total_reports > 0
     ORDER BY total_reports DESC LIMIT 8`,
    [...dateParams, ...dateParams]
  );

  // Monthly report trend (computed cleanly in JS for MySQL & SQLite parity)
  const [lostDates] = await db.query(`SELECT created_at FROM lost_reports WHERE deleted_at IS NULL ${dateCond('created_at')} ORDER BY created_at DESC LIMIT 1000`, dateParams);
  const [foundDates] = await db.query(`SELECT created_at FROM found_reports WHERE deleted_at IS NULL ${dateCond('created_at')} ORDER BY created_at DESC LIMIT 1000`, dateParams);
  const monthMap = new Map();
  for (const r of lostDates) {
    const key = String(r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at).slice(0, 7);
    if (!monthMap.has(key)) monthMap.set(key, { month: key, lost: 0, found: 0 });
    monthMap.get(key).lost += 1;
  }
  for (const r of foundDates) {
    const key = String(r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at).slice(0, 7);
    if (!monthMap.has(key)) monthMap.set(key, { month: key, lost: 0, found: 0 });
    monthMap.get(key).found += 1;
  }
  const monthlyChart = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-6);

  return {
    daysKey,
    dateLabel: daysKey === 'all' ? 'All Time' : `Last ${daysKey} Days`,
    kpis: {
      totalUsers,
      activeUsers,
      totalLost,
      totalFound,
      openActiveReports,
      matchedReports,
      totalMatches,
      totalRecovered,
      recoveryRatePct,
      avgRecoveryHours,
      pendingReports,
      pendingClaims,
      acceptedClaims,
      rejectedClaims,
      openReports,
      openFraudFlags
    },
    categoryChart,
    divisionChart,
    districtChart,
    monthlyChart
  };
}

/**
 * GET /admin/analytics/export.pdf & /admin/analytics/export.csv
 */
async function exportAnalytics(req, res, next) {
  try {
    const data = await computeAdminAnalytics(req.query.days || 'all');
    await auditService.logAudit({
      actorId: req.user.id,
      action: req.path.endsWith('.pdf') ? 'admin.analytics.export_pdf' : 'admin.analytics.export_csv',
      entityType: 'analytics',
      req,
      details: { days: data.daysKey }
    });

    if (req.path.endsWith('.pdf')) {
      const pdfBuf = await pdfExport.generateAdminAnalyticsPdf(data);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="lostfinder-analytics-${data.daysKey}.pdf"`);
      return res.send(pdfBuf);
    }

    const csv = csvExport.buildCsv(
      ['Metric', 'Value', 'Window'],
      Object.entries(data.kpis).map(([k, v]) => [k, v === null ? 'N/A' : v, data.dateLabel])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lostfinder-analytics-${data.daysKey}.csv"`);
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /admin/exports/:entity.csv — Safe formula-injection-protected CSV exports for Reports, Claims, Recoveries
 */
async function exportAdminCsv(req, res, next) {
  try {
    const entity = String(req.params.entity || '').toLowerCase();
    let headers = [];
    let rows = [];
    let filename = `lostfinder-${entity}.csv`;

    if (entity === 'reports') {
      const type = req.query.type === 'found' ? 'found' : 'lost';
      const table = type === 'found' ? 'found_reports' : 'lost_reports';
      const dateCol = type === 'found' ? 'found_date' : 'lost_date';
      filename = `lostfinder-${type}-reports.csv`;
      const [recs] = await db.query(
        `SELECT r.case_id, i.item_name, c.name AS category_name, i.brand, i.color,
                ds.name AS district_name, r.approximate_location, r.${dateCol} AS event_date,
                r.report_status, u.full_name AS reporter_name, r.created_at
         FROM ${table} r
         JOIN items i ON r.item_id = i.id
         JOIN categories c ON i.category_id = c.id
         JOIN districts ds ON r.district_id = ds.id
         JOIN users u ON r.user_id = u.id
         WHERE r.deleted_at IS NULL
         ORDER BY r.created_at DESC LIMIT 1000`
      );
      headers = ['Case ID', 'Item Name', 'Category', 'Brand', 'Color', 'District', 'Location', 'Event Date', 'Status', 'Reporter', 'Created At'];
      rows = recs.map((r) => [r.case_id, r.item_name, r.category_name, r.brand || '', r.color || '', r.district_name, r.approximate_location, String(r.event_date || '').slice(0, 10), r.report_status, r.reporter_name, String(r.created_at || '').slice(0, 19)]);
    } else if (entity === 'claims') {
      const [recs] = await db.query(
        `SELECT cl.claim_code, cl.claim_type, cl.claim_status,
                COALESCE(fr.case_id, lr.case_id) AS report_case_id,
                COALESCE(fi.item_name, li.item_name) AS item_name,
                u.full_name AS claimant_name, cl.created_at
         FROM claims cl
         LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
         LEFT JOIN items fi ON fr.item_id = fi.id
         LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
         LEFT JOIN items li ON lr.item_id = li.id
         JOIN users u ON cl.claimant_id = u.id
         ORDER BY cl.created_at DESC LIMIT 1000`
      );
      headers = ['Claim Code', 'Claim Type', 'Status', 'Report Case ID', 'Item Name', 'Claimant', 'Submitted At'];
      rows = recs.map((r) => [r.claim_code, r.claim_type, r.claim_status, r.report_case_id || '', r.item_name || '', r.claimant_name, String(r.created_at || '').slice(0, 19)]);
    } else if (entity === 'recoveries') {
      const [recs] = await db.query(
        `SELECT rr.recovery_code, cl.claim_code, c.name AS category_name, ds.name AS district_name,
                ow.full_name AS owner_name, fd.full_name AS finder_name, rr.recovered_at
         FROM recovery_records rr
         JOIN claims cl ON rr.claim_id = cl.id
         JOIN categories c ON rr.category_id = c.id
         JOIN districts ds ON rr.district_id = ds.id
         JOIN users ow ON rr.owner_id = ow.id
         JOIN users fd ON rr.finder_id = fd.id
         ORDER BY rr.recovered_at DESC LIMIT 1000`
      );
      headers = ['Recovery Code', 'Claim Code', 'Category', 'District', 'Owner', 'Finder', 'Recovered At'];
      rows = recs.map((r) => [r.recovery_code, r.claim_code, r.category_name, r.district_name, r.owner_name, r.finder_name, String(r.recovered_at || '').slice(0, 19)]);
    } else {
      return res.status(400).send('Unsupported CSV export entity.');
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: `admin.export_csv.${entity}`,
      entityType: entity,
      req,
      details: { rowCount: rows.length }
    });

    const csv = csvExport.buildCsv(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /admin/audit-logs — Searchable, Filterable, Paginated Immutable Audit Log Viewer
 */
async function listAuditLogsAdmin(req, res, next) {
  try {
    const q = String(req.query.q || '').trim();
    const role = String(req.query.role || '').trim();
    const action = String(req.query.action || '').trim();
    const entityType = String(req.query.entity_type || '').trim();
    const ip = String(req.query.ip || '').trim();
    const dateFrom = String(req.query.date_from || '').trim();
    const dateTo = String(req.query.date_to || '').trim();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 25;
    const offset = (page - 1) * limit;

    const conds = ['1=1'];
    const params = [];
    if (q) {
      conds.push('(u.full_name LIKE ? OR u.email LIKE ? OR al.action LIKE ? OR al.reason LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }
    if (role) {
      conds.push('r.name = ?');
      params.push(role);
    }
    if (action) {
      conds.push('al.action LIKE ?');
      params.push(`%${action}%`);
    }
    if (entityType) {
      conds.push('al.entity_type = ?');
      params.push(entityType);
    }
    if (ip) {
      conds.push('al.ip_address LIKE ?');
      params.push(`%${ip}%`);
    }
    if (dateFrom) {
      conds.push('al.created_at >= ?');
      params.push(`${dateFrom} 00:00:00`);
    }
    if (dateTo) {
      conds.push('al.created_at <= ?');
      params.push(`${dateTo} 23:59:59`);
    }

    const whereSql = conds.join(' AND ');
    const countRow = await db.queryOne(
      `SELECT COUNT(*) AS total
       FROM audit_logs al
       LEFT JOIN users u ON al.actor_id = u.id
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE ${whereSql}`,
      params
    );
    const total = Number(countRow?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const [logs] = await db.query(
      `SELECT al.*, u.full_name AS actor_name, u.email AS actor_email, r.name AS actor_role
       FROM audit_logs al
       LEFT JOIN users u ON al.actor_id = u.id
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE ${whereSql}
       ORDER BY al.created_at DESC, al.id DESC
       LIMIT ${limit} OFFSET ${offset}`,
      params
    );

    const [entityTypes] = await db.query('SELECT DISTINCT entity_type FROM audit_logs ORDER BY entity_type ASC');
    const [roles] = await db.query('SELECT name, display_name FROM roles ORDER BY id ASC');

    return res.render('admin/audit-logs', {
      title: 'Audit Log Viewer — Admin',
      activeTab: 'audit',
      logs,
      entityTypes: entityTypes.map((e) => e.entity_type),
      roles,
      filters: { q, role, action, entity_type: entityType, ip, date_from: dateFrom, date_to: dateTo },
      pagination: { page, totalPages, total }
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /admin/backups — Encrypted Backup Management Interface
 */
async function getBackupsAdmin(req, res, next) {
  try {
    const backups = backupAdminService.listBackups();
    const history = backupAdminService.getBackupHistory(25);
    const activeDbClient = db.getActiveClient();
    const activeDbName = require('../config/environment').db.database;

    return res.render('admin/backups', {
      title: 'Database Backups & Restore — Admin',
      activeTab: 'backups',
      backups,
      history,
      activeDbClient,
      activeDbName
    });
  } catch (err) {
    return next(err);
  }
}

async function postCreateBackupAdmin(req, res, next) {
  try {
    const tier = req.body.tier === 'weekly' ? 'weekly' : 'daily';
    const result = await backupAdminService.createEncryptedBackup(tier);
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.backup.create',
      entityType: 'backup',
      req,
      details: { tier, filename: result.meta.filename, bytesEncrypted: result.meta.bytesEncrypted }
    });
    setFlash(req, 'success', `Encrypted ${tier} backup created: ${result.meta.filename} (AES-256-GCM + SHA-256 verified).`);
    return res.redirect('/admin/backups');
  } catch (err) {
    setFlash(req, 'danger', `Backup creation failed: ${err.message}`);
    return res.redirect('/admin/backups');
  }
}

async function postVerifyBackupAdmin(req, res, next) {
  try {
    const { tier, filename } = req.body;
    const verified = backupAdminService.verifyEncryptedBackup(tier, filename);
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.backup.verify',
      entityType: 'backup',
      req,
      details: { tier: verified.tier, filename: verified.filename, tables: verified.createTableCount }
    });
    setFlash(req, 'success', `Backup integrity PASSED for ${verified.filename} (${verified.createTableCount} tables, SHA-256 ${verified.sha256Prefix}...).`);
    return res.redirect('/admin/backups');
  } catch (err) {
    setFlash(req, 'danger', `Backup integrity verification FAILED: ${err.message}`);
    return res.redirect('/admin/backups');
  }
}

async function postRestoreBackupAdmin(req, res, next) {
  try {
    const { tier, filename, target_db, confirm_text } = req.body;
    // Always restore to a separate non-live verification DB from the web UI for maximum safety
    const summary = await backupAdminService.restoreEncryptedBackup({
      tier,
      filename,
      targetDb: target_db || 'lostfinder_restore_verify',
      confirmText: confirm_text,
      allowLiveOverwrite: false
    });
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.backup.restore_verify',
      entityType: 'backup',
      req,
      details: { filename, targetDb: summary.targetDb, tableCount: summary.tableCount }
    });
    setFlash(req, 'success', `Backup restored safely to verification database "${summary.targetDb}" (${summary.tableCount} tables, ${summary.foreignKeyCount} FKs verified). Live database was NOT overwritten.`);
    return res.redirect('/admin/backups');
  } catch (err) {
    setFlash(req, 'danger', `Restore blocked or failed: ${err.message}`);
    return res.redirect('/admin/backups');
  }
}

/**
 * POST /admin/reports/archive-expired — Runs safe expiry archiving (never archives reports with active claims/handovers)
 */
async function postRunReportArchiving(req, res, next) {
  try {
    const result = await reportLifecycle.archiveExpiredReports({ dryRun: false });
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.reports.archive_expired',
      entityType: 'report',
      req,
      details: result
    });
    setFlash(
      req,
      'info',
      `Archiving pass complete (${result.expiryDays}-day window): archived ${result.archivedCount} expired report(s), protected ${result.skippedActiveCount} report(s) with active claims/handovers.`
    );
    return res.redirect('/admin/reports');
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /admin/users/:id/contribution-adjust — Admin review & adjustment of contribution score
 */
async function postAdjustContributionScore(req, res, next) {
  try {
    const userId = parseInt(req.params.id, 10);
    const { delta_points, reason } = req.body;
    await contributionService.recordAdminScoreAdjustment({
      userId,
      deltaPoints: delta_points,
      reason,
      adminId: req.user.id
    });
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.contribution.adjust',
      entityType: 'user',
      entityId: userId,
      req,
      reason
    });
    setFlash(req, 'success', 'User contribution score adjusted and logged.');
    return res.redirect(`/admin/users/${userId}`);
  } catch (err) {
    setFlash(req, 'danger', err.message);
    return res.redirect(`/admin/users/${req.params.id}`);
  }
}

module.exports = {
  computeAdminAnalytics,
  exportAnalytics,
  exportAdminCsv,
  listAuditLogsAdmin,
  getBackupsAdmin,
  postCreateBackupAdmin,
  postVerifyBackupAdmin,
  postRestoreBackupAdmin,
  postRunReportArchiving,
  postAdjustContributionScore
};
