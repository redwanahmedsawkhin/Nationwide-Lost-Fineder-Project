'use strict';

const db = require('../config/database');
const env = require('../config/environment');
const { setFlash, isAdminRole } = require('../middleware/auth');
const { sanitizeRedirectUrl } = require('../utils/safeRedirect');
const savedItemService = require('../services/savedItemService');
const notificationService = require('../services/notificationService');
const contributionService = require('../services/contributionService');
const reportLifecycle = require('../services/reportLifecycleService');
const pdfExport = require('../services/pdfExportService');
const qrCodeService = require('../services/qrCodeService');
const auditService = require('../services/auditService');

function getPublicBaseUrl(req) {
  if (env.isProd) return String(env.appUrl || '').replace(/\/+$/, '');
  if (req && typeof req.get === 'function' && req.get('host')) {
    return `${req.protocol}://${req.get('host')}`;
  }
  return String(env.appUrl || `http://localhost:${env.port}`).replace(/\/+$/, '');
}

/**
 * POST /preferences/language
 * Switches UI language between Bengali (bn) and English (en), persisting via cookie, session, and DB profile.
 */
async function postSwitchLanguage(req, res, next) {
  try {
    const lang = req.body.lang === 'bn' ? 'bn' : 'en';
    res.cookie('lf_lang', lang, {
      httpOnly: false,
      sameSite: 'lax',
      maxAge: 365 * 24 * 60 * 60 * 1000
    });
    if (req.session) {
      req.session.lang = lang;
    }
    if (req.user) {
      await db.execute(
        'UPDATE user_profiles SET preferred_language = ? WHERE user_id = ?',
        [lang, req.user.id]
      );
    }
    const back = sanitizeRedirectUrl(req.body.return_to || req.get('referer'), '/');
    return res.redirect(back);
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /saved/:type/:id/toggle
 */
async function postToggleSavedItem(req, res, next) {
  try {
    const reportType = req.params.type === 'found' ? 'found' : 'lost';
    const reportId = parseInt(req.params.id, 10);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      return res.status(400).redirect('/dashboard');
    }

    const result = await savedItemService.toggleSavedItem(req.user.id, reportType, reportId);
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.json({ ok: true, saved: result.saved, caseId: result.caseId });
    }
    setFlash(
      req,
      'success',
      result.saved
        ? `Saved ${result.caseId} to your watchlist. You will be alerted if matching reports appear.`
        : `Removed ${result.caseId} from your saved watchlist.`
    );
    const back = sanitizeRedirectUrl(req.body.return_to, `/${reportType}/${reportId}`);
    return res.redirect(back);
  } catch (err) {
    if (err.message === 'Report not found.') {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Report not found.' });
    }
    return next(err);
  }
}

/**
 * GET /saved
 */
async function getSavedItemsPage(req, res, next) {
  try {
    const savedItems = await savedItemService.listSavedItems(req.user.id, 50);
    return res.render('dashboard/saved', {
      title: 'Saved Watchlist — LostFinder Bangladesh',
      savedItems
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /profile/notifications
 */
async function postUpdateNotificationPreferences(req, res, next) {
  try {
    await notificationService.updatePreferences(req.user.id, {
      potential_matches: Boolean(req.body.potential_matches),
      strong_matches: Boolean(req.body.strong_matches),
      claim_updates: Boolean(req.body.claim_updates),
      messages: Boolean(req.body.messages),
      recovery_updates: Boolean(req.body.recovery_updates),
      system_announcements: Boolean(req.body.system_announcements)
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'user.notification_preferences.update',
      entityType: 'user',
      entityId: req.user.id,
      req
    });

    setFlash(req, 'success', 'Notification preferences saved. Essential security notices remain active.');
    return res.redirect('/profile#notification-preferences');
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /reports/:type/:id/reactivate
 */
async function postReactivateReport(req, res, next) {
  try {
    const reportType = req.params.type === 'found' ? 'found' : 'lost';
    const reportId = parseInt(req.params.id, 10);
    if (!Number.isInteger(reportId) || reportId <= 0) {
      return res.status(400).redirect('/dashboard');
    }

    const table = reportType === 'found' ? 'found_reports' : 'lost_reports';
    const report = await db.queryOne(`SELECT id, user_id, case_id, report_status FROM ${table} WHERE id = ? AND deleted_at IS NULL`, [reportId]);
    if (!report) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Report not found.' });
    }
    const isOwner = Number(report.user_id) === Number(req.user.id);
    const isAdmin = isAdminRole(req.user);
    if (!isOwner && !isAdmin) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Only the report owner or an administrator can reactivate this report.' });
    }
    if (report.report_status === 'recovered') {
      setFlash(req, 'warning', 'Recovered reports cannot be reactivated.');
      return res.redirect(`/${reportType}/${reportId}`);
    }

    await reportLifecycle.reactivateReport({ reportType, reportId, actorId: req.user.id });
    await auditService.logAudit({
      actorId: req.user.id,
      action: `${reportType}_report.reactivate`,
      entityType: `${reportType}_report`,
      entityId: reportId,
      req
    });

    setFlash(req, 'success', `Report ${report.case_id} has been reactivated and restored to public listings.`);
    return res.redirect(`/${reportType}/${reportId}`);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /reports/:type/:id/qr.svg — Local QR Code pointing ONLY to public report URL
 */
async function getReportQrSvg(req, res, next) {
  try {
    const reportType = req.params.type === 'found' ? 'found' : 'lost';
    const reportId = parseInt(req.params.id, 10);
    if (!Number.isInteger(reportId) || reportId <= 0) return res.status(400).send('Invalid ID');

    const table = reportType === 'found' ? 'found_reports' : 'lost_reports';
    const report = await db.queryOne(
      `SELECT id, case_id, is_demo FROM ${table} WHERE id = ? AND deleted_at IS NULL`,
      [reportId]
    );
    if (!report || ((env.isProd || process.env.NODE_ENV === 'production') && Number(report.is_demo) === 1)) {
      return res.status(404).send('Report not found');
    }

    const publicUrl = `${getPublicBaseUrl(req)}/${reportType}/${report.id}`;
    const svg = await qrCodeService.generateReportQrSvg(publicUrl);
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(svg);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /reports/:type/:id/poster — Print-friendly QR poster & report summary
 */
async function getReportQrPoster(req, res, next) {
  try {
    const reportType = req.params.type === 'found' ? 'found' : 'lost';
    const reportId = parseInt(req.params.id, 10);
    const table = reportType === 'found' ? 'found_reports' : 'lost_reports';
    const dateCol = reportType === 'found' ? 'found_date' : 'lost_date';
    const report = await db.queryOne(
      `SELECT r.id, r.case_id, r.approximate_location, r.${dateCol} AS event_date, r.report_status, r.is_demo,
              i.item_name, i.brand, i.model, i.color, i.description,
              c.name AS category_name, dv.name AS division_name, ds.name AS district_name, up.name AS upazila_name
       FROM ${table} r
       JOIN items i ON r.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN divisions dv ON r.division_id = dv.id
       JOIN districts ds ON r.district_id = ds.id
       LEFT JOIN upazilas up ON r.upazila_id = up.id
       WHERE r.id = ? AND r.deleted_at IS NULL`,
      [reportId]
    );
    if (!report || ((env.isProd || process.env.NODE_ENV === 'production') && Number(report.is_demo) === 1)) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Report not found.' });
    }
    const publicUrl = `${getPublicBaseUrl(req)}/${reportType}/${report.id}`;
    const qrDataUrl = await qrCodeService.generateReportQrDataUrl(publicUrl);

    return res.render('reports/poster', {
      title: `Printable QR Poster — ${report.case_id}`,
      report,
      reportType,
      publicUrl,
      qrDataUrl
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /reports/:type/:id/export.pdf — Local PDF Summary of a public report
 */
async function getReportSummaryPdf(req, res, next) {
  try {
    const reportType = req.params.type === 'found' ? 'found' : 'lost';
    const reportId = parseInt(req.params.id, 10);
    const table = reportType === 'found' ? 'found_reports' : 'lost_reports';
    const dateCol = reportType === 'found' ? 'found_date' : 'lost_date';
    const report = await db.queryOne(
      `SELECT r.id, r.case_id, r.approximate_location, r.${dateCol} AS event_date, r.report_status, r.is_demo,
              i.item_name, i.brand, i.model, i.color, i.description,
              ${reportType === 'lost' ? 'i.unique_characteristics' : 'NULL AS unique_characteristics'},
              c.name AS category_name, dv.name AS division_name, ds.name AS district_name, up.name AS upazila_name
       FROM ${table} r
       JOIN items i ON r.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN divisions dv ON r.division_id = dv.id
       JOIN districts ds ON r.district_id = ds.id
       LEFT JOIN upazilas up ON r.upazila_id = up.id
       WHERE r.id = ? AND r.deleted_at IS NULL`,
      [reportId]
    );
    if (!report || ((env.isProd || process.env.NODE_ENV === 'production') && Number(report.is_demo) === 1)) {
      return res.status(404).send('Report not found');
    }

    const pdfBuf = await pdfExport.generateReportSummaryPdf({ report, reportType });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${report.case_id}-summary.pdf"`);
    return res.send(pdfBuf);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /claims/:id/receipt & GET /claims/:id/receipt.pdf — Authorized Printable Claim Receipt (no private evidence)
 */
async function getClaimReceipt(req, res, next) {
  try {
    const claimId = parseInt(req.params.id, 10);
    const claim = await db.queryOne(
      `SELECT cl.id, cl.claim_code, cl.claim_type, cl.claim_status, cl.claimant_id, cl.created_at,
              fr.id AS found_report_id, fr.case_id AS found_case_id, fr.user_id AS finder_id,
              lr.id AS lost_report_id, lr.case_id AS lost_case_id, lr.user_id AS lost_owner_id,
              COALESCE(fi.item_name, li.item_name) AS item_name,
              COALESCE(fr.case_id, lr.case_id) AS target_case_id,
              u.full_name AS claimant_name
       FROM claims cl
       LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
       LEFT JOIN items fi ON fr.item_id = fi.id
       LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
       LEFT JOIN items li ON lr.item_id = li.id
       JOIN users u ON cl.claimant_id = u.id
       WHERE cl.id = ?`,
      [claimId]
    );
    if (!claim) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }
    const uid = Number(req.user.id);
    const authorized =
      uid === Number(claim.claimant_id) ||
      uid === Number(claim.finder_id) ||
      uid === Number(claim.lost_owner_id) ||
      isAdminRole(req.user);

    if (!authorized) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'You are not authorized to view this claim receipt.' });
    }

    if (req.path.endsWith('.pdf')) {
      const pdfBuf = await pdfExport.generateClaimReceiptPdf({ claim });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${claim.claim_code}-receipt.pdf"`);
      return res.send(pdfBuf);
    }

    return res.render('claims/receipt', {
      title: `Claim Receipt — ${claim.claim_code}`,
      claim
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /recoveries/:id/certificate & GET /recoveries/:id/certificate.pdf
 * Strictly issued ONLY for actual completed recovery records to authorized owner, finder, or admin.
 */
async function getRecoveryCertificate(req, res, next) {
  try {
    const recoveryId = parseInt(req.params.id, 10);
    const recovery = await db.queryOne(
      `SELECT rr.*, cl.claim_code, cl.claim_status,
              c.name AS category_name, ds.name AS district_name,
              fr.case_id AS found_case_id, lr.case_id AS lost_case_id,
              ow.full_name AS owner_name, fd.full_name AS finder_name
       FROM recovery_records rr
       JOIN claims cl ON rr.claim_id = cl.id
       JOIN categories c ON rr.category_id = c.id
       JOIN districts ds ON rr.district_id = ds.id
       LEFT JOIN found_reports fr ON rr.found_report_id = fr.id
       LEFT JOIN lost_reports lr ON rr.lost_report_id = lr.id
       JOIN users ow ON rr.owner_id = ow.id
       JOIN users fd ON rr.finder_id = fd.id
       WHERE rr.id = ?`,
      [recoveryId]
    );
    if (!recovery || !['completed', 'approved'].includes(recovery.claim_status)) {
      return res.status(404).render('pages/error', {
        title: 'Certificate Unavailable',
        statusCode: 404,
        message: 'Recovery certificates are only issued for verified, completed recoveries.'
      });
    }

    const uid = Number(req.user.id);
    const authorized = uid === Number(recovery.owner_id) || uid === Number(recovery.finder_id) || isAdminRole(req.user);
    if (!authorized) {
      return res.status(403).render('pages/error', {
        title: 'Forbidden',
        statusCode: 403,
        message: 'You are not authorized to access this recovery certificate.'
      });
    }

    if (req.path.endsWith('.pdf')) {
      const pdfBuf = await pdfExport.generateRecoveryCertificatePdf({ recovery });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${recovery.recovery_code}-certificate.pdf"`);
      return res.send(pdfBuf);
    }

    return res.render('claims/certificate', {
      title: `Recovery Certificate — ${recovery.recovery_code}`,
      recovery
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /profile/contributions.pdf — User's own contribution summary PDF
 */
async function getUserContributionPdf(req, res, next) {
  try {
    const summary = await contributionService.getUserContributionSummary(req.user.id);
    const [recoveries] = await db.query(
      'SELECT id, recovery_code, recovered_at FROM recovery_records WHERE owner_id = ? OR finder_id = ? ORDER BY recovered_at DESC',
      [req.user.id, req.user.id]
    );
    const pdfBuf = await pdfExport.generateUserContributionPdf({
      user: req.user,
      summary,
      recoveries
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="lostfinder-contribution-summary.pdf"');
    return res.send(pdfBuf);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /offline — Safe local PWA offline fallback page (static, contains zero private user data)
 */
function getOfflinePage(req, res) {
  return res.render('pages/offline', {
    title: 'Offline — LostFinder Bangladesh'
  });
}

module.exports = {
  postSwitchLanguage,
  postToggleSavedItem,
  getSavedItemsPage,
  postUpdateNotificationPreferences,
  postReactivateReport,
  getReportQrSvg,
  getReportQrPoster,
  getReportSummaryPdf,
  getClaimReceipt,
  getRecoveryCertificate,
  getUserContributionPdf,
  getOfflinePage
};
