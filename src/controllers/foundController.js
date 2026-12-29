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

async function listFoundReports(req, res, next) {
  try {
    const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
    const result = await apiController.searchReports({ ...req.query, type: 'found' });

    return res.render('reports/list', {
      title: 'Found Items — LostFinder Bangladesh',
      reportType: 'found',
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

async function getNewFoundForm(req, res, next) {
  try {
    const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
    return res.render('reports/found-form', {
      title: 'Report a Found Item — LostFinder Bangladesh',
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

async function createFoundReport(req, res, next) {
  try {
    // Reject cross-type form submissions explicitly
    if (req.body.expected_report_type && req.body.expected_report_type !== 'found') {
      cleanupUploadedFiles(req);
      return res.status(400).render('pages/error', {
        title: 'Invalid Report Type',
        statusCode: 400,
        message: 'A Lost Item form cannot be submitted to the Found Item endpoint.'
      });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      cleanupUploadedFiles(req);
      const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
      const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
      return res.status(400).render('reports/found-form', {
        title: 'Report a Found Item — LostFinder Bangladesh',
        mode: 'create',
        categories,
        divisions,
        report: req.body,
        errors: errors.array()
      });
    }

    const {
      item_name, category_id, brand, model, color, description,
      division_id, district_id, upazila_id, local_area_id, approximate_location,
      latitude, longitude, found_date, found_time,
      hidden_characteristics, private_markings, serial_or_imei, internal_details, verification_notes,
      vq_question_1, vq_answer_1, vq_question_2, vq_answer_2
    } = req.body;

    // Duplicate-submission guard: prevent double-click duplicate reports within 60 seconds
    const recentDup = await db.queryOne(
      `SELECT fr.id, fr.case_id, fr.created_at
       FROM found_reports fr JOIN items i ON fr.item_id = i.id
       WHERE fr.user_id = ? AND fr.deleted_at IS NULL
         AND LOWER(i.item_name) = ? AND LOWER(i.description) = ?
       ORDER BY fr.id DESC LIMIT 1`,
      [req.user.id, String(item_name).trim().toLowerCase(), String(description).trim().toLowerCase()]
    );
    if (recentDup && (Date.now() - new Date(recentDup.created_at).getTime()) < 60000) {
      cleanupUploadedFiles(req);
      setFlash(req, 'info', `Found Report ${recentDup.case_id} was already submitted moments ago.`);
      return res.redirect(`/found/${recentDup.id}`);
    }

    const autoPub = await db.queryOne("SELECT setting_value FROM platform_settings WHERE setting_key = 'auto_publish_reports'");
    const initialStatus = autoPub && autoPub.setting_value === 'false' ? 'pending_review' : 'published';

    const fraudSignals = await aiService.checkDuplicateAndFraudSignals({
      userId: req.user.id,
      reportType: 'found',
      itemName: item_name,
      description,
      categoryId: Number(category_id),
      districtId: Number(district_id)
    });

    const created = await db.transaction(async (tx) => {
      const caseId = await caseIdService.generateCaseId(tx);
      const itemRes = await tx.execute(
        `INSERT INTO items (category_id, item_name, brand, model, color, description)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          Number(category_id),
          String(item_name).trim(),
          brand ? String(brand).trim() : null,
          model ? String(model).trim() : null,
          color ? String(color).trim() : null,
          String(description).trim()
        ]
      );

      const repRes = await tx.execute(
        `INSERT INTO found_reports (
           case_id, user_id, item_id, division_id, district_id, upazila_id, local_area_id,
           approximate_location, latitude, longitude, found_date, found_time, report_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          found_date,
          found_time ? String(found_time).trim() : null,
          initialStatus
        ]
      );

      // Private identifying details stored encrypted — NEVER serialized publicly
      await tx.execute(
        `INSERT INTO private_item_details (
           found_report_id, hidden_characteristics_encrypted, private_markings_encrypted,
           serial_or_imei_encrypted, internal_details_encrypted, verification_notes_encrypted
         ) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          repRes.insertId,
          privacyService.encryptText(hidden_characteristics),
          privacyService.encryptText(private_markings),
          privacyService.encryptText(serial_or_imei),
          privacyService.encryptText(internal_details),
          privacyService.encryptText(verification_notes)
        ]
      );

      // Optional verification questions defined by finder (answers encrypted)
      const questions = [
        { q: vq_question_1, a: vq_answer_1 },
        { q: vq_question_2, a: vq_answer_2 }
      ];
      for (const pair of questions) {
        if (pair.q && String(pair.q).trim() && pair.a && String(pair.a).trim()) {
          await tx.execute(
            `INSERT INTO verification_questions (found_report_id, question_text, expected_answer_encrypted, created_by)
             VALUES (?, ?, ?, ?)`,
            [repRes.insertId, String(pair.q).trim(), privacyService.encryptText(pair.a), req.user.id]
          );
        }
      }

      // Handle public AND private image uploads separately
      const publicFiles = (req.files && req.files.public_images) || [];
      for (const file of publicFiles) {
        const proc = await imageProcessingService.processUploadedPublicImage(file.path, file.mimetype);
        await tx.execute(
          `INSERT INTO item_images (item_id, report_type, report_id, filename, original_name, mime_type, file_size, storage_zone, is_sensitive, uploaded_by, thumbnail_filename, image_width, image_height)
           VALUES (?, 'found', ?, ?, ?, ?, ?, 'public', 0, ?, ?, ?, ?)`,
          [itemRes.insertId, repRes.insertId, file.filename, file.originalname, file.mimetype, proc.fileSize || file.size, req.user.id, proc.thumbnailFilename || null, proc.width || null, proc.height || null]
        );
      }

      const privateFiles = (req.files && req.files.private_images) || [];
      for (const file of privateFiles) {
        await tx.execute(
          `INSERT INTO item_images (item_id, report_type, report_id, filename, original_name, mime_type, file_size, storage_zone, is_sensitive, uploaded_by)
           VALUES (?, 'found', ?, ?, ?, ?, ?, 'private', 1, ?)`,
          [itemRes.insertId, repRes.insertId, file.filename, file.originalname, file.mimetype, file.size, req.user.id]
        );
      }

      for (const sig of fraudSignals) {
        await tx.execute(
          `INSERT INTO fraud_flags (entity_type, entity_id, user_id, flag_type, severity, details, ai_generated, status)
           VALUES ('found_report', ?, ?, ?, ?, ?, 1, 'open')`,
          [repRes.insertId, req.user.id, sig.flagType, sig.severity, sig.details]
        );
      }

      return { id: repRes.insertId, caseId };
    });

    const matches = await matchingService.evaluateMatchesForReport('found', created.id, { notify: true });
    if (req.files && Array.isArray(req.files.public_images) && req.files.public_images.length > 0) {
      matchingService.enqueueReportAiProcessing('found', created.id, { notify: false }).catch(() => {});
    }
    suspiciousActivityService.evaluateReportActivity({ reportType: 'found', reportId: created.id, userId: req.user.id }).catch(() => {});
    reportLifecycle.recordReportEvent({
      reportType: 'found',
      reportId: created.id,
      eventType: 'report_created',
      title: 'Found report published',
      description: `Case ${created.caseId} published on LostFinder Bangladesh.`,
      actorId: req.user.id,
      visibility: 'public'
    }).catch(() => {});

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'found_report.create',
      entityType: 'found_report',
      entityId: created.id,
      req,
      details: { caseId: created.caseId, matchCount: matches.length }
    });

    setFlash(
      req,
      'success',
      `Found Report ${created.caseId} published! Private identifying details are securely encrypted and hidden from the public.${matches.length > 0 ? ` Found ${matches.length} potential match(es).` : ''}`
    );
    return res.redirect(`/found/${created.id}`);
  } catch (err) {
    return next(err);
  }
}

async function getFoundReportDetail(req, res, next) {
  try {
    const id = Number(req.params.id);
    const row = await db.queryOne(
      `SELECT fr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description,
              c.name AS category_name, c.icon AS category_icon,
              dv.name AS division_name, ds.name AS district_name, up.name AS upazila_name, la.name AS local_area_name,
              usr.full_name AS reporter_name, usr.is_phone_verified AS reporter_phone_verified,
              usr.is_email_verified AS reporter_email_verified, prof.recovery_count AS reporter_recovery_count
       FROM found_reports fr
       JOIN items i ON fr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN divisions dv ON fr.division_id = dv.id
       JOIN districts ds ON fr.district_id = ds.id
       LEFT JOIN upazilas up ON fr.upazila_id = up.id
       LEFT JOIN local_areas la ON fr.local_area_id = la.id
       JOIN users usr ON fr.user_id = usr.id
       LEFT JOIN user_profiles prof ON prof.user_id = usr.id
       WHERE fr.id = ? AND fr.deleted_at IS NULL`,
      [id]
    );

    if (!row) {
      return res.status(404).render('pages/error', { title: 'Report Not Found', statusCode: 404, message: 'Found report not found.' });
    }

    const isOwner = req.user && Number(req.user.id) === Number(row.user_id);
    const isAdmin = isAdminRole(req.user);
    const isProduction = env.isProd || process.env.NODE_ENV === 'production';

    if (isProduction && Number(row.is_demo) === 1 && !isAdmin) {
      return res.status(404).render('pages/error', { title: 'Report Not Found', statusCode: 404, message: 'Found report not found.' });
    }

    if (['draft', 'rejected'].includes(row.report_status) && !isOwner && !isAdmin) {
      return res.status(404).render('pages/error', { title: 'Report Unavailable', statusCode: 404, message: 'This report is not publicly visible.' });
    }

    // Public images ONLY on public view
    const [images] = await db.query(
      `SELECT id, filename, original_name, storage_zone FROM item_images
       WHERE report_type = 'found' AND report_id = ? AND storage_zone = 'public' ORDER BY id ASC`,
      [id]
    );

    // Verification question PROMPTS (NEVER expected_answer!)
    const [vQuestions] = await db.query(
      'SELECT id, question_text FROM verification_questions WHERE found_report_id = ? ORDER BY id ASC',
      [id]
    );

    let ownerPrivateInfo = null;
    let matches = [];
    let existingClaims = [];

    if (isOwner || isAdmin) {
      const priv = await db.queryOne('SELECT * FROM private_item_details WHERE found_report_id = ?', [id]);
      const [privImages] = await db.query(
        `SELECT id, original_name, mime_type FROM item_images
         WHERE report_type = 'found' AND report_id = ? AND storage_zone = 'private' ORDER BY id ASC`,
        [id]
      );
      const [fullQs] = await db.query(
        'SELECT id, question_text, expected_answer_encrypted FROM verification_questions WHERE found_report_id = ? ORDER BY id ASC',
        [id]
      );

      ownerPrivateInfo = {
        hidden_characteristics: priv ? privacyService.decryptText(priv.hidden_characteristics_encrypted) : null,
        private_markings: priv ? privacyService.decryptText(priv.private_markings_encrypted) : null,
        serial_or_imei: priv ? privacyService.decryptText(priv.serial_or_imei_encrypted) : null,
        internal_details: priv ? privacyService.decryptText(priv.internal_details_encrypted) : null,
        verification_notes: priv ? privacyService.decryptText(priv.verification_notes_encrypted) : null,
        privateImages: privImages,
        questionsWithAnswers: fullQs.map((q) => ({
          id: q.id,
          question_text: q.question_text,
          expected_answer: privacyService.decryptText(q.expected_answer_encrypted)
        }))
      };

      const [mRows] = await db.query(
        `SELECT m.*, lr.case_id AS lost_case_id, li.item_name AS lost_item_name, ds.name AS lost_district
         FROM matches m
         JOIN lost_reports lr ON m.lost_report_id = lr.id
         JOIN items li ON lr.item_id = li.id
         JOIN districts ds ON lr.district_id = ds.id
         WHERE m.found_report_id = ? AND lr.deleted_at IS NULL
         ORDER BY m.match_score DESC`,
        [id]
      );
      matches = mRows;

      const [clRows] = await db.query(
        `SELECT cl.id, cl.claim_code, cl.claim_status, cl.is_disputed, cl.created_at, u.full_name AS claimant_name
         FROM claims cl JOIN users u ON cl.claimant_id = u.id
         WHERE cl.found_report_id = ? ORDER BY cl.created_at DESC`,
        [id]
      );
      existingClaims = clRows;
    }

    const publicReport = privacyService.serializePublicReport(row, 'found');
    const isSaved = req.user ? await savedItemService.isSavedByUser(req.user.id, 'found', id) : false;
    const timeline = await reportLifecycle.getReportTimeline('found', id, {
      isOwner,
      isAdmin,
      createdAt: row.created_at,
      caseId: row.case_id,
      reportStatus: row.report_status
    });

    return res.render('reports/detail', {
      title: `${publicReport.item_name} (${publicReport.case_id}) — LostFinder Bangladesh`,
      reportType: 'found',
      report: publicReport,
      images,
      isOwner,
      isAdmin,
      isSaved,
      timeline,
      ownerPrivateInfo,
      matches,
      verificationQuestions: vQuestions,
      existingClaims
    });
  } catch (err) {
    return next(err);
  }
}

async function getEditFoundForm(req, res, next) {
  try {
    const id = Number(req.params.id);
    const row = await db.queryOne(
      `SELECT fr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description
       FROM found_reports fr JOIN items i ON fr.item_id = i.id
       WHERE fr.id = ? AND fr.deleted_at IS NULL`,
      [id]
    );
    if (!row) return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Found report not found.' });
    if (Number(row.user_id) !== Number(req.user.id) && !isAdminRole(req.user)) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'You can only edit your own reports.' });
    }

    const priv = await db.queryOne('SELECT * FROM private_item_details WHERE found_report_id = ?', [id]);
    const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');

    return res.render('reports/found-form', {
      title: `Edit ${row.case_id} — LostFinder Bangladesh`,
      mode: 'edit',
      categories,
      divisions,
      report: {
        ...row,
        hidden_characteristics: priv ? privacyService.decryptText(priv.hidden_characteristics_encrypted) : '',
        private_markings: priv ? privacyService.decryptText(priv.private_markings_encrypted) : '',
        serial_or_imei: priv ? privacyService.decryptText(priv.serial_or_imei_encrypted) : '',
        internal_details: priv ? privacyService.decryptText(priv.internal_details_encrypted) : '',
        verification_notes: priv ? privacyService.decryptText(priv.verification_notes_encrypted) : ''
      },
      errors: []
    });
  } catch (err) {
    return next(err);
  }
}

async function updateFoundReport(req, res, next) {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Found report not found.' });
    }
    const row = await db.queryOne('SELECT * FROM found_reports WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Found report not found.' });
    if (Number(row.user_id) !== Number(req.user.id) && !isAdminRole(req.user)) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'You cannot modify another user\'s report.' });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      const [categories] = await db.query('SELECT id, name, name_bn FROM categories WHERE is_active = 1 ORDER BY sort_order ASC');
      const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
      return res.status(400).render('reports/found-form', {
        title: `Edit ${row.case_id} — LostFinder Bangladesh`,
        mode: 'edit',
        categories,
        divisions,
        report: {
          ...row,
          item_name: req.body.item_name,
          category_id: req.body.category_id,
          brand: req.body.brand,
          model: req.body.model,
          color: req.body.color,
          description: req.body.description,
          division_id: req.body.division_id,
          district_id: req.body.district_id,
          upazila_id: req.body.upazila_id,
          local_area_id: req.body.local_area_id,
          approximate_location: req.body.approximate_location,
          found_date: req.body.found_date,
          found_time: req.body.found_time,
          hidden_characteristics: req.body.hidden_characteristics,
          private_markings: req.body.private_markings,
          serial_or_imei: req.body.serial_or_imei,
          internal_details: req.body.internal_details,
          verification_notes: req.body.verification_notes,
          id
        },
        errors: errors.array()
      });
    }

    // Strict allowlisted field extraction (prevents mass assignment of report_status, user_id, case_id, is_demo)
    const {
      item_name, category_id, brand, model, color, description,
      division_id, district_id, upazila_id, local_area_id, approximate_location,
      latitude, longitude, found_date, found_time,
      hidden_characteristics, private_markings, serial_or_imei, internal_details, verification_notes
    } = req.body;

    const safeLat = latitude !== undefined && String(latitude).trim() !== '' && Number.isFinite(Number(latitude)) ? Number(latitude) : null;
    const safeLng = longitude !== undefined && String(longitude).trim() !== '' && Number.isFinite(Number(longitude)) ? Number(longitude) : null;

    await db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE items SET category_id = ?, item_name = ?, brand = ?, model = ?, color = ?, description = ? WHERE id = ?`,
        [
          Number(category_id),
          String(item_name).trim(),
          brand ? String(brand).trim().slice(0, 100) : null,
          model ? String(model).trim().slice(0, 100) : null,
          color ? String(color).trim().slice(0, 60) : null,
          String(description).trim(),
          row.item_id
        ]
      );
      await tx.execute(
        `UPDATE found_reports
         SET division_id = ?, district_id = ?, upazila_id = ?, local_area_id = ?,
             approximate_location = ?, latitude = ?, longitude = ?, found_date = ?, found_time = ?
         WHERE id = ?`,
        [
          Number(division_id),
          Number(district_id),
          upazila_id ? Number(upazila_id) : null,
          local_area_id ? Number(local_area_id) : null,
          String(approximate_location).trim(),
          safeLat,
          safeLng,
          found_date,
          found_time ? String(found_time).trim().slice(0, 30) : null,
          id
        ]
      );
      await tx.execute(
        `UPDATE private_item_details
         SET hidden_characteristics_encrypted = ?, private_markings_encrypted = ?,
             serial_or_imei_encrypted = ?, internal_details_encrypted = ?, verification_notes_encrypted = ?
         WHERE found_report_id = ?`,
        [
          privacyService.encryptText(hidden_characteristics),
          privacyService.encryptText(private_markings),
          privacyService.encryptText(serial_or_imei),
          privacyService.encryptText(internal_details),
          privacyService.encryptText(verification_notes),
          id
        ]
      );
    });

    await matchingService.evaluateMatchesForReport('found', id, { notify: true });
    await auditService.logAudit({ actorId: req.user.id, action: 'found_report.update', entityType: 'found_report', entityId: id, req });

    setFlash(req, 'success', `Found Report ${row.case_id} updated.`);
    return res.redirect(`/found/${id}`);
  } catch (err) {
    return next(err);
  }
}

async function updateFoundStatus(req, res, next) {
  try {
    const id = Number(req.params.id);
    const action = req.body.action;
    const row = await db.queryOne('SELECT * FROM found_reports WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Found report not found.' });
    if (Number(row.user_id) !== Number(req.user.id) && !isAdminRole(req.user)) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Unauthorized.' });
    }

    if (action === 'deactivate') {
      await db.execute("UPDATE found_reports SET report_status = 'closed' WHERE id = ?", [id]);
      setFlash(req, 'info', `Found Report ${row.case_id} closed.`);
    } else if (action === 'delete') {
      await db.execute("UPDATE found_reports SET deleted_at = NOW(), report_status = 'closed' WHERE id = ?", [id]);
      await aiOrchestrator.purgeReportAiArtifacts('found', id).catch(() => {});
      setFlash(req, 'info', `Found Report ${row.case_id} deleted.`);
      return res.redirect('/dashboard');
    }

    await auditService.logAudit({ actorId: req.user.id, action: `found_report.${action}`, entityType: 'found_report', entityId: id, req });
    return res.redirect(`/found/${id}`);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listFoundReports,
  getNewFoundForm,
  createFoundReport,
  getFoundReportDetail,
  getEditFoundForm,
  updateFoundReport,
  updateFoundStatus
};
