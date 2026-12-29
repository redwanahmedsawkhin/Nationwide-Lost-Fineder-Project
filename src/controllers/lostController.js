'use strict';

const { validationResult } = require('express-validator');
const db = require('../config/database');
const env = require('../config/environment');
const { setFlash, isAdminRole } = require('../middleware/auth');
const { cleanupUploadedFiles } = require('../middleware/upload');
const privacyService = require('../services/privacyService');
const caseIdService = require('../services/caseIdService');
const matchingService = require('../services/matchingService');
const aiService = require('../services/aiService');
const aiOrchestrator = require('../services/ai/aiMatchingOrchestrator');
const imageProcessingService = require('../services/imageProcessingService');
const suspiciousActivityService = require('../services/suspiciousActivityService');
const savedItemService = require('../services/savedItemService');
const reportLifecycle = require('../services/reportLifecycleService');
const auditService = require('../services/auditService');
const apiController = require('./apiController');

async function listLostReports(req, res, next) {
  try {
    const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
    const result = await apiController.searchReports({ ...req.query, type: 'lost' });

    return res.render('reports/list', {
      title: 'Lost Items — LostFinder Bangladesh',
      reportType: 'lost',
      categories,
      divisions,
      filters: req.query,
      items: result.items,
      pagination: result.pagination
    });
  } catch (err) {
    return next(err);
  }
}

async function getNewLostForm(req, res, next) {
  try {
    const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
    return res.render('reports/lost-form', {
      title: 'Report a Lost Item — LostFinder Bangladesh',
      mode: 'create',
      categories,
      divisions,
      report: null,
      errors: []
    });
  } catch (err) {
    return next(err);
  }
}

async function createLostReport(req, res, next) {
  try {
    // Reject cross-type form submissions explicitly
    if (req.body.expected_report_type && req.body.expected_report_type !== 'lost') {
      cleanupUploadedFiles(req);
      return res.status(400).render('pages/error', {
        title: 'Invalid Report Type',
        statusCode: 400,
        message: 'A Found Item form cannot be submitted to the Lost Item endpoint.'
      });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      cleanupUploadedFiles(req);
      const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
      const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
      return res.status(400).render('reports/lost-form', {
        title: 'Report a Lost Item — LostFinder Bangladesh',
        mode: 'create',
        categories,
        divisions,
        report: req.body,
        errors: errors.array()
      });
    }

    const {
      item_name, category_id, brand, model, color, description, unique_characteristics,
      division_id, district_id, upazila_id, local_area_id, approximate_location,
      latitude, longitude, lost_date, lost_time, optional_identifying_info, serial_number, imei
    } = req.body;

    // Duplicate-submission guard: prevent double-click duplicate reports within 60 seconds
    const recentDup = await db.queryOne(
      `SELECT lr.id, lr.case_id, lr.created_at
       FROM lost_reports lr JOIN items i ON lr.item_id = i.id
       WHERE lr.user_id = ? AND lr.deleted_at IS NULL
         AND LOWER(i.item_name) = ? AND LOWER(i.description) = ?
       ORDER BY lr.id DESC LIMIT 1`,
      [req.user.id, String(item_name).trim().toLowerCase(), String(description).trim().toLowerCase()]
    );
    if (recentDup && (Date.now() - new Date(recentDup.created_at).getTime()) < 60000) {
      cleanupUploadedFiles(req);
      setFlash(req, 'info', `Lost Report ${recentDup.case_id} was already submitted moments ago.`);
      return res.redirect(`/lost/${recentDup.id}`);
    }

    // Check auto-publish platform setting
    const autoPub = await db.queryOne("SELECT setting_value FROM platform_settings WHERE setting_key = 'auto_publish_reports'");
    const initialStatus = autoPub && autoPub.setting_value === 'false' ? 'pending_review' : 'published';

    // Check duplicate & fraud signals before saving
    const fraudSignals = await aiService.checkDuplicateAndFraudSignals({
      userId: req.user.id,
      reportType: 'lost',
      itemName: item_name,
      description,
      categoryId: Number(category_id),
      districtId: Number(district_id)
    });

    const created = await db.transaction(async (tx) => {
      const caseId = await caseIdService.generateCaseId(tx);
      const itemRes = await tx.execute(
        `INSERT INTO items (category_id, item_name, brand, model, color, description, unique_characteristics, serial_number_encrypted, imei_encrypted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(category_id),
          String(item_name).trim(),
          brand ? String(brand).trim() : null,
          model ? String(model).trim() : null,
          color ? String(color).trim() : null,
          String(description).trim(),
          unique_characteristics ? String(unique_characteristics).trim() : null,
          privacyService.encryptText(serial_number),
          privacyService.encryptText(imei)
        ]
      );

      const repRes = await tx.execute(
        `INSERT INTO lost_reports (
           case_id, user_id, item_id, division_id, district_id, upazila_id, local_area_id,
           approximate_location, latitude, longitude, lost_date, lost_time,
           optional_identifying_info_encrypted, report_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          caseId,
          req.user.id,
          itemRes.insertId,
          Number(division_id),
          Number(district_id),
          upazila_id ? Number(upazila_id) : null,
          local_area_id ? Number(local_area_id) : null,
          String(approximate_location).trim(),
          latitude ? Number(latitude) : null,
          longitude ? Number(longitude) : null,
          lost_date,
          lost_time ? String(lost_time).trim() : null,
          privacyService.encryptText(optional_identifying_info),
          initialStatus
        ]
      );

      const files = Array.isArray(req.files) ? req.files : [];
      for (const file of files) {
        const proc = await imageProcessingService.processUploadedPublicImage(file.path, file.mimetype);
        const analysis = await aiService.analyzeItemImageMetadata({
          originalName: file.originalname,
          mimeType: file.mimetype,
          fileSize: proc.fileSize || file.size
        });
        await tx.execute(
          `INSERT INTO item_images (item_id, report_type, report_id, filename, original_name, mime_type, file_size, storage_zone, is_sensitive, uploaded_by, thumbnail_filename, image_width, image_height)
           VALUES (?, 'lost', ?, ?, ?, ?, ?, 'public', ?, ?, ?, ?, ?)`,
          [itemRes.insertId, repRes.insertId, file.filename, file.originalname, file.mimetype, proc.fileSize || file.size, analysis.possibleSensitiveDocument ? 1 : 0, req.user.id, proc.thumbnailFilename || null, proc.width || null, proc.height || null]
        );
      }

      for (const sig of fraudSignals) {
        await tx.execute(
          `INSERT INTO fraud_flags (entity_type, entity_id, user_id, flag_type, severity, details, ai_generated, status)
           VALUES ('lost_report', ?, ?, ?, ?, ?, 1, 'open')`,
          [repRes.insertId, req.user.id, sig.flagType, sig.severity, sig.details]
        );
      }

      return { id: repRes.insertId, caseId };
    });

    // Run automatic weighted + local AI matching engine (and enqueue background visual/OCR indexing if photos exist)
    const matches = await matchingService.evaluateMatchesForReport('lost', created.id, { notify: true });
    if (Array.isArray(req.files) && req.files.length > 0) {
      matchingService.enqueueReportAiProcessing('lost', created.id, { notify: false }).catch(() => {});
    }
    suspiciousActivityService.evaluateReportActivity({ reportType: 'lost', reportId: created.id, userId: req.user.id }).catch(() => {});
    reportLifecycle.recordReportEvent({
      reportType: 'lost',
      reportId: created.id,
      eventType: 'report_created',
      title: 'Lost report published',
      description: `Case ${created.caseId} published on LostFinder Bangladesh.`,
      actorId: req.user.id,
      visibility: 'public'
    }).catch(() => {});

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'lost_report.create',
      entityType: 'lost_report',
      entityId: created.id,
      req,
      details: { caseId: created.caseId, matchCount: matches.length }
    });

    setFlash(
      req,
      'success',
      `Lost Report ${created.caseId} submitted! ${matches.length > 0 ? `We immediately found ${matches.length} potential match(es).` : 'We will notify you automatically if a matching Found Report appears.'}`
    );
    return res.redirect(`/lost/${created.id}`);
  } catch (err) {
    return next(err);
  }
}

async function getLostReportDetail(req, res, next) {
  try {
    const id = Number(req.params.id);
    const row = await db.queryOne(
      `SELECT lr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics,
              i.serial_number_encrypted, i.imei_encrypted,
              c.name AS category_name, c.icon AS category_icon,
              dv.name AS division_name, ds.name AS district_name, up.name AS upazila_name, la.name AS local_area_name,
              usr.full_name AS reporter_name, usr.is_phone_verified AS reporter_phone_verified,
              usr.is_email_verified AS reporter_email_verified, prof.recovery_count AS reporter_recovery_count
       FROM lost_reports lr
       JOIN items i ON lr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN divisions dv ON lr.division_id = dv.id
       JOIN districts ds ON lr.district_id = ds.id
       LEFT JOIN upazilas up ON lr.upazila_id = up.id
       LEFT JOIN local_areas la ON lr.local_area_id = la.id
       JOIN users usr ON lr.user_id = usr.id
       LEFT JOIN user_profiles prof ON prof.user_id = usr.id
       WHERE lr.id = ? AND lr.deleted_at IS NULL`,
      [id]
    );

    if (!row) {
      return res.status(404).render('pages/error', { title: 'Report Not Found', statusCode: 404, message: 'Lost report not found.' });
    }

    const isOwner = req.user && Number(req.user.id) === Number(row.user_id);
    const isAdmin = isAdminRole(req.user);
    const isProduction = env.isProd || process.env.NODE_ENV === 'production';

    if (isProduction && Number(row.is_demo) === 1 && !isAdmin) {
      return res.status(404).render('pages/error', { title: 'Report Not Found', statusCode: 404, message: 'Lost report not found.' });
    }

    if (['draft', 'rejected'].includes(row.report_status) && !isOwner && !isAdmin) {
      return res.status(404).render('pages/error', { title: 'Report Unavailable', statusCode: 404, message: 'This report is not publicly visible.' });
    }

    const [images] = await db.query(
      `SELECT id, filename, original_name, storage_zone FROM item_images
       WHERE report_type = 'lost' AND report_id = ? AND storage_zone = 'public' ORDER BY id ASC`,
      [id]
    );

    let matches = [];
    let existingClaims = [];
    let myActiveClaim = null;
    if (isOwner || isAdmin) {
      const [mRows] = await db.query(
        `SELECT m.*, fr.case_id AS found_case_id, fi.item_name AS found_item_name, ds.name AS found_district
         FROM matches m
         JOIN found_reports fr ON m.found_report_id = fr.id
         JOIN items fi ON fr.item_id = fi.id
         JOIN districts ds ON fr.district_id = ds.id
         WHERE m.lost_report_id = ? AND fr.deleted_at IS NULL
         ORDER BY m.match_score DESC`,
        [id]
      );
      matches = mRows;

      const [clRows] = await db.query(
        `SELECT cl.id, cl.claim_code, cl.claim_type, cl.claim_status, cl.is_disputed, cl.created_at, u.full_name AS claimant_name
         FROM claims cl JOIN users u ON cl.claimant_id = u.id
         WHERE cl.lost_report_id = ? AND cl.found_report_id IS NULL
         ORDER BY cl.created_at DESC`,
        [id]
      );
      existingClaims = clRows;
    } else if (req.user) {
      myActiveClaim = await db.queryOne(
        `SELECT id, claim_code, claim_type, claim_status
         FROM claims
         WHERE lost_report_id = ? AND found_report_id IS NULL AND claimant_id = ?
           AND claim_status IN ('pending','under_review','more_info_required','accepted','approved','disputed')
         LIMIT 1`,
        [id, req.user.id]
      );
    }

    const publicReport = privacyService.serializePublicReport(row, 'lost');
    const isSaved = req.user ? await savedItemService.isSavedByUser(req.user.id, 'lost', id) : false;
    const timeline = await reportLifecycle.getReportTimeline('lost', id, {
      isOwner,
      isAdmin,
      createdAt: row.created_at,
      caseId: row.case_id,
      reportStatus: row.report_status
    });
    const ownerPrivateInfo = (isOwner || isAdmin)
      ? {
          optional_identifying_info: privacyService.decryptText(row.optional_identifying_info_encrypted),
          serial_number: privacyService.decryptText(row.serial_number_encrypted),
          imei: privacyService.decryptText(row.imei_encrypted)
        }
      : null;

    return res.render('reports/detail', {
      title: `${publicReport.item_name} (${publicReport.case_id}) — LostFinder Bangladesh`,
      reportType: 'lost',
      report: publicReport,
      images,
      isOwner,
      isAdmin,
      isSaved,
      timeline,
      ownerPrivateInfo,
      matches,
      verificationQuestions: [],
      existingClaims,
      myActiveClaim
    });
  } catch (err) {
    return next(err);
  }
}

async function getEditLostForm(req, res, next) {
  try {
    const id = Number(req.params.id);
    const row = await db.queryOne(
      `SELECT lr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics,
              i.serial_number_encrypted, i.imei_encrypted
       FROM lost_reports lr JOIN items i ON lr.item_id = i.id
       WHERE lr.id = ? AND lr.deleted_at IS NULL`,
      [id]
    );
    if (!row) return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    if (Number(row.user_id) !== Number(req.user.id) && !isAdminRole(req.user)) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'You can only edit your own reports.' });
    }

    const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');

    return res.render('reports/lost-form', {
      title: `Edit ${row.case_id} — LostFinder Bangladesh`,
      mode: 'edit',
      categories,
      divisions,
      report: {
        ...row,
        optional_identifying_info: privacyService.decryptText(row.optional_identifying_info_encrypted),
        serial_number: privacyService.decryptText(row.serial_number_encrypted),
        imei: privacyService.decryptText(row.imei_encrypted)
      },
      errors: []
    });
  } catch (err) {
    return next(err);
  }
}

async function updateLostReport(req, res, next) {
  try {
    const id = Number(req.params.id);
    const row = await db.queryOne('SELECT * FROM lost_reports WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    if (Number(row.user_id) !== Number(req.user.id) && !isAdminRole(req.user)) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'You cannot modify another user\'s report.' });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
      const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
      return res.status(400).render('reports/lost-form', {
        title: `Edit ${row.case_id} — LostFinder Bangladesh`,
        mode: 'edit',
        categories,
        divisions,
        report: { ...row, ...req.body, id },
        errors: errors.array()
      });
    }

    const {
      item_name, category_id, brand, model, color, description, unique_characteristics,
      division_id, district_id, upazila_id, local_area_id, approximate_location,
      latitude, longitude, lost_date, lost_time, optional_identifying_info, serial_number, imei
    } = req.body;

    await db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE items
         SET category_id = ?, item_name = ?, brand = ?, model = ?, color = ?, description = ?,
             unique_characteristics = ?, serial_number_encrypted = ?, imei_encrypted = ?
         WHERE id = ?`,
        [
          Number(category_id),
          String(item_name).trim(),
          brand ? String(brand).trim() : null,
          model ? String(model).trim() : null,
          color ? String(color).trim() : null,
          String(description).trim(),
          unique_characteristics ? String(unique_characteristics).trim() : null,
          privacyService.encryptText(serial_number),
          privacyService.encryptText(imei),
          row.item_id
        ]
      );

      await tx.execute(
        `UPDATE lost_reports
         SET division_id = ?, district_id = ?, upazila_id = ?, local_area_id = ?,
             approximate_location = ?, latitude = ?, longitude = ?, lost_date = ?, lost_time = ?,
             optional_identifying_info_encrypted = ?
         WHERE id = ?`,
        [
          Number(division_id),
          Number(district_id),
          upazila_id ? Number(upazila_id) : null,
          local_area_id ? Number(local_area_id) : null,
          String(approximate_location).trim(),
          latitude ? Number(latitude) : null,
          longitude ? Number(longitude) : null,
          lost_date,
          lost_time ? String(lost_time).trim() : null,
          privacyService.encryptText(optional_identifying_info),
          id
        ]
      );
    });

    await matchingService.evaluateMatchesForReport('lost', id, { notify: true });
    await auditService.logAudit({ actorId: req.user.id, action: 'lost_report.update', entityType: 'lost_report', entityId: id, req });

    setFlash(req, 'success', `Lost Report ${row.case_id} updated and matches refreshed.`);
    return res.redirect(`/lost/${id}`);
  } catch (err) {
    return next(err);
  }
}

async function updateLostStatus(req, res, next) {
  try {
    const id = Number(req.params.id);
    const action = req.body.action;
    const row = await db.queryOne('SELECT * FROM lost_reports WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    if (Number(row.user_id) !== Number(req.user.id) && !isAdminRole(req.user)) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Unauthorized status change.' });
    }

    if (action === 'deactivate') {
      await db.execute("UPDATE lost_reports SET report_status = 'closed' WHERE id = ?", [id]);
      setFlash(req, 'info', `Report ${row.case_id} has been closed/deactivated.`);
    } else if (action === 'delete') {
      await db.execute("UPDATE lost_reports SET deleted_at = NOW(), report_status = 'closed' WHERE id = ?", [id]);
      await aiOrchestrator.purgeReportAiArtifacts('lost', id).catch(() => {});
      setFlash(req, 'info', `Report ${row.case_id} has been deleted.`);
      return res.redirect('/dashboard');
    } else if (action === 'recovered') {
      await db.execute("UPDATE lost_reports SET report_status = 'recovered' WHERE id = ?", [id]);
      setFlash(req, 'success', `Report ${row.case_id} marked as recovered!`);
    }

    await auditService.logAudit({ actorId: req.user.id, action: `lost_report.${action}`, entityType: 'lost_report', entityId: id, req });
    return res.redirect(`/lost/${id}`);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listLostReports,
  getNewLostForm,
  createLostReport,
  getLostReportDetail,
  getEditLostForm,
  updateLostReport,
  updateLostStatus
};
