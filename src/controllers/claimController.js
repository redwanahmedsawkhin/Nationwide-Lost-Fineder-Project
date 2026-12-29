'use strict';

const path = require('path');
const fs = require('fs');
const db = require('../config/database');
const env = require('../config/environment');
const { setFlash, isAdminRole, isStaffRole } = require('../middleware/auth');
const { sanitizeFilenameForPath, cleanupUploadedFiles } = require('../middleware/upload');
const privacyService = require('../services/privacyService');
const caseIdService = require('../services/caseIdService');
const matchingService = require('../services/matchingService');
const notificationService = require('../services/notificationService');
const auditService = require('../services/auditService');
const claimWorkflow = require('../services/claimWorkflowService');

function isValidIsoDateNotFuture(dateStr) {
  const s = String(dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const parsed = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) return false;
  // Allow +1 day buffer for local timezone vs UTC
  const maxAllowed = Date.now() + 86400000;
  return parsed.getTime() <= maxAllowed;
}

async function fetchPublicLostReportForClaim(lostId) {
  return db.queryOne(
    `SELECT lr.*, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics,
            c.name AS category_name, c.icon AS category_icon,
            dv.name AS division_name, ds.name AS district_name, up.name AS upazila_name,
            u.full_name AS reporter_name, u.is_email_verified AS reporter_email_verified, u.is_phone_verified AS reporter_phone_verified
     FROM lost_reports lr
     JOIN items i ON lr.item_id = i.id
     JOIN categories c ON i.category_id = c.id
     JOIN divisions dv ON lr.division_id = dv.id
     JOIN districts ds ON lr.district_id = ds.id
     LEFT JOIN upazilas up ON lr.upazila_id = up.id
     JOIN users u ON lr.user_id = u.id
     WHERE lr.id = ? AND lr.deleted_at IS NULL`,
    [lostId]
  );
}

async function fetchFullClaimRow(claimId) {
  return db.queryOne(
    `SELECT cl.*,
            fr.case_id AS found_case_id, fr.user_id AS finder_id, fr.report_status AS found_status,
            lr.case_id AS lost_case_id, lr.user_id AS lost_owner_id, lr.report_status AS lost_status,
            lr.lost_date AS report_lost_date, lr.approximate_location AS report_lost_location,
            COALESCE(fi.item_name, li.item_name) AS item_name,
            COALESCE(fi.brand, li.brand) AS brand,
            COALESCE(fi.model, li.model) AS model,
            COALESCE(fi.color, li.color) AS color,
            COALESCE(fc.name, lc.name) AS category_name,
            COALESCE(fds.name, lds.name) AS district_name,
            claimant.full_name AS claimant_name,
            claimant.is_email_verified AS claimant_email_verified,
            claimant.is_phone_verified AS claimant_phone_verified,
            COALESCE(cprof.recovery_count, 0) AS claimant_recovery_count,
            finder.full_name AS finder_name,
            lost_owner.full_name AS lost_owner_name
     FROM claims cl
     LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
     LEFT JOIN items fi ON fr.item_id = fi.id
     LEFT JOIN categories fc ON fi.category_id = fc.id
     LEFT JOIN districts fds ON fr.district_id = fds.id
     LEFT JOIN users finder ON fr.user_id = finder.id
     LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
     LEFT JOIN items li ON lr.item_id = li.id
     LEFT JOIN categories lc ON li.category_id = lc.id
     LEFT JOIN districts lds ON lr.district_id = lds.id
     LEFT JOIN users lost_owner ON lr.user_id = lost_owner.id
     JOIN users claimant ON cl.claimant_id = claimant.id
     LEFT JOIN user_profiles cprof ON cprof.user_id = claimant.id
     WHERE cl.id = ?`,
    [claimId]
  );
}

// ============================================================================
// A. DIRECT CLAIM — "I FOUND THIS ITEM" (FOUND_BY_CLAIMANT) ON LOST REPORT
// ============================================================================

async function getDirectFoundClaimForm(req, res, next) {
  try {
    const lostId = Number(req.params.lostId);
    if (!Number.isInteger(lostId) || lostId <= 0) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    }

    const lost = await fetchPublicLostReportForClaim(lostId);
    if (!lost) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    }
    if (Number(lost.user_id) === Number(req.user.id)) {
      setFlash(req, 'warning', 'You cannot submit a claim on your own Lost Report.');
      return res.redirect(`/lost/${lostId}`);
    }
    if (['draft', 'recovered', 'closed', 'rejected'].includes(lost.report_status)) {
      setFlash(req, 'warning', 'This Lost Report is already closed, recovered, or unavailable for new claims.');
      return res.redirect(`/lost/${lostId}`);
    }

    // Check existing active claim by this user on this Lost Report
    const existing = await db.queryOne(
      `SELECT id, claim_code FROM claims
       WHERE lost_report_id = ? AND found_report_id IS NULL AND claimant_id = ?
         AND claim_status IN ('pending','under_review','more_info_required','accepted','approved','disputed')
       LIMIT 1`,
      [lostId, req.user.id]
    );
    if (existing) {
      setFlash(req, 'info', `You already have an active claim (${existing.claim_code}) on this Lost Report.`);
      return res.redirect(`/claims/${existing.id}`);
    }

    return res.render('claims/direct-found', {
      title: `I Found This Item (${lost.case_id}) — LostFinder Bangladesh`,
      lost: privacyService.serializePublicReport(lost, 'lost'),
      formData: {},
      errors: []
    });
  } catch (err) {
    return next(err);
  }
}

async function createDirectFoundClaim(req, res, next) {
  try {
    const lostId = Number(req.params.lostId);
    if (!Number.isInteger(lostId) || lostId <= 0) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Invalid Lost Report ID.' });
    }

    const lost = await fetchPublicLostReportForClaim(lostId);
    if (!lost) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    }

    if (Number(lost.user_id) === Number(req.user.id)) {
      cleanupUploadedFiles(req);
      await auditService.logAudit({
        actorId: req.user.id,
        action: 'claim.self_claim_blocked',
        entityType: 'lost_report',
        entityId: lostId,
        req,
        status: 'failure',
        reason: 'Attempted FOUND_BY_CLAIMANT self-claim on own Lost Report'
      });
      return res.status(403).render('pages/error', {
        title: 'Self-Claim Not Allowed',
        statusCode: 403,
        message: 'You cannot submit a Found Item claim on your own Lost Report.'
      });
    }

    if (['draft', 'recovered', 'closed', 'rejected'].includes(lost.report_status)) {
      cleanupUploadedFiles(req);
      return res.status(400).render('pages/error', {
        title: 'Report Unavailable',
        statusCode: 400,
        message: 'This Lost Report is closed, recovered, or unavailable for claims.'
      });
    }

    const { has_item_physically, found_location_text, found_date, claimant_message } = req.body;
    const errors = [];

    if (has_item_physically === 'no') {
      errors.push({
        msg: 'You must currently have physical possession of the item to submit an "I Found This Item" claim. We cannot falsely record possession if you do not have the item.'
      });
    } else if (has_item_physically !== 'yes') {
      errors.push({ msg: 'Please confirm whether you currently have physical possession of this item (Yes/No).' });
    }

    const cleanLocation = String(found_location_text || '').trim();
    if (cleanLocation.length < 3 || cleanLocation.length > 255) {
      errors.push({ msg: 'Please enter where you found the item (3–255 characters).' });
    }

    const cleanDate = String(found_date || '').trim();
    if (!isValidIsoDateNotFuture(cleanDate)) {
      errors.push({ msg: 'Please enter a valid date when you found the item (not in the future).' });
    }

    const cleanMessage = claimant_message ? String(claimant_message).trim().slice(0, 1500) : null;

    if (errors.length > 0) {
      cleanupUploadedFiles(req);
      return res.status(400).render('claims/direct-found', {
        title: `I Found This Item (${lost.case_id}) — LostFinder Bangladesh`,
        lost: privacyService.serializePublicReport(lost, 'lost'),
        formData: { has_item_physically, found_location_text, found_date, claimant_message },
        errors
      });
    }

    // Prevent duplicate active claim by the same user on the same Lost Report
    // (Different users CAN still submit separate claims for owner review!)
    const duplicate = await db.queryOne(
      `SELECT id, claim_code FROM claims
       WHERE lost_report_id = ? AND found_report_id IS NULL AND claimant_id = ?
         AND claim_status IN ('pending','under_review','more_info_required','accepted','approved','disputed')
       LIMIT 1`,
      [lostId, req.user.id]
    );
    if (duplicate) {
      cleanupUploadedFiles(req);
      setFlash(req, 'warning', `You already have an active claim (${duplicate.claim_code}) on this Lost Report.`);
      return res.redirect(`/claims/${duplicate.id}`);
    }

    const statementSummary = `I currently have this item in my possession. Found at: ${cleanLocation} on ${cleanDate}.${cleanMessage ? ` Message: ${cleanMessage}` : ''}`;

    const created = await db.transaction(async (tx) => {
      const claimCode = caseIdService.generateReferenceCode('CLM');
      const resClaim = await tx.execute(
        `INSERT INTO claims (
           claim_code, claim_type, found_report_id, lost_report_id, match_id, claimant_id,
           has_item_physically, found_location_text, found_date,
           claim_status, ownership_statement, claimant_message
         ) VALUES (?, ?, NULL, ?, NULL, ?, 1, ?, ?, 'pending', ?, ?)`,
        [
          claimCode,
          claimWorkflow.CLAIM_TYPES.FOUND_BY_CLAIMANT,
          lostId,
          req.user.id,
          cleanLocation,
          cleanDate,
          statementSummary,
          cleanMessage
        ]
      );
      const claimId = resClaim.insertId;

      if (req.file) {
        await tx.execute(
          `INSERT INTO ownership_evidence (claim_id, evidence_type, description, filename, original_name, mime_type, file_size, uploaded_by)
           VALUES (?, 'photo', ?, ?, ?, ?, ?, ?)`,
          [
            claimId,
            'Item photo submitted via Quick Found Claim',
            req.file.filename,
            req.file.originalname,
            req.file.mimetype,
            req.file.size,
            req.user.id
          ]
        );
      }

      await claimWorkflow.recordStatusHistory(tx, {
        claimId,
        fromStatus: null,
        toStatus: 'pending',
        changedBy: req.user.id,
        note: 'Direct Found Item claim submitted (physical possession confirmed).'
      });

      await tx.execute(
        "UPDATE lost_reports SET report_status = 'under_verification' WHERE id = ? AND report_status IN ('published','matched')",
        [lostId]
      );

      // Ensure private secure messaging conversation is ready between owner & finder without exposing phone/email
      await tx.execute(
        `INSERT INTO conversations (found_report_id, lost_report_id, claim_id, participant_one_id, participant_two_id, status)
         VALUES (NULL, ?, ?, ?, ?, 'active')`,
        [lostId, claimId, lost.user_id, req.user.id]
      );

      return { id: claimId, claimCode };
    });

    await notificationService.createNotification({
      userId: lost.user_id,
      type: 'new_claim',
      title: `Someone Found Your Item (${created.claimCode})`,
      message: `A community member reported finding your item for Lost Report ${lost.case_id} near ${cleanLocation}. Review the claim in your dashboard before arranging a safe handover.`,
      linkUrl: `/claims/${created.id}`,
      metadata: { claimId: created.id, claimType: claimWorkflow.CLAIM_TYPES.FOUND_BY_CLAIMANT, lostReportId: lostId }
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'claim.direct_found.create',
      entityType: 'claim',
      entityId: created.id,
      req,
      details: { claimCode: created.claimCode, lostReportId: lostId, claimType: claimWorkflow.CLAIM_TYPES.FOUND_BY_CLAIMANT }
    });

    // Non-blocking background match check when a Direct Claim is submitted (Trigger 3.1 #5)
    matchingService.enqueueReportAiProcessing('lost', lostId, { notify: true }).catch(() => {});

    setFlash(req, 'success', `Quick Found Claim ${created.claimCode} submitted! The original owner has been notified and can now review your claim or message you securely.`);
    return res.redirect(`/claims/${created.id}`);
  } catch (err) {
    cleanupUploadedFiles(req);
    return next(err);
  }
}

// ============================================================================
// B. DIRECT CLAIM — "THIS ITEM BELONGS TO ME" (OWNER_CLAIM) ON LOST REPORT
// ============================================================================

async function getDirectOwnerClaimForm(req, res, next) {
  try {
    const lostId = Number(req.params.lostId);
    if (!Number.isInteger(lostId) || lostId <= 0) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    }

    const lost = await fetchPublicLostReportForClaim(lostId);
    if (!lost) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    }
    if (Number(lost.user_id) === Number(req.user.id)) {
      setFlash(req, 'warning', 'You cannot submit an ownership claim on your own Lost Report.');
      return res.redirect(`/lost/${lostId}`);
    }
    if (['draft', 'recovered', 'closed', 'rejected'].includes(lost.report_status)) {
      setFlash(req, 'warning', 'This Lost Report is already closed, recovered, or unavailable for new claims.');
      return res.redirect(`/lost/${lostId}`);
    }

    const existing = await db.queryOne(
      `SELECT id, claim_code FROM claims
       WHERE lost_report_id = ? AND found_report_id IS NULL AND claimant_id = ?
         AND claim_status IN ('pending','under_review','more_info_required','accepted','approved','disputed')
       LIMIT 1`,
      [lostId, req.user.id]
    );
    if (existing) {
      setFlash(req, 'info', `You already have an active claim (${existing.claim_code}) on this Lost Report.`);
      return res.redirect(`/claims/${existing.id}`);
    }

    return res.render('claims/direct-owner', {
      title: `This Item Belongs to Me (${lost.case_id}) — LostFinder Bangladesh`,
      lost: privacyService.serializePublicReport(lost, 'lost'),
      formData: {},
      errors: []
    });
  } catch (err) {
    return next(err);
  }
}

async function createDirectOwnerClaim(req, res, next) {
  try {
    const lostId = Number(req.params.lostId);
    if (!Number.isInteger(lostId) || lostId <= 0) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Invalid Lost Report ID.' });
    }

    const lost = await fetchPublicLostReportForClaim(lostId);
    if (!lost) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Lost report not found.' });
    }

    if (Number(lost.user_id) === Number(req.user.id)) {
      cleanupUploadedFiles(req);
      await auditService.logAudit({
        actorId: req.user.id,
        action: 'claim.self_claim_blocked',
        entityType: 'lost_report',
        entityId: lostId,
        req,
        status: 'failure',
        reason: 'Attempted OWNER_CLAIM self-claim on own Lost Report'
      });
      return res.status(403).render('pages/error', {
        title: 'Self-Claim Not Allowed',
        statusCode: 403,
        message: 'You cannot submit an ownership claim on your own Lost Report.'
      });
    }

    if (['draft', 'recovered', 'closed', 'rejected'].includes(lost.report_status)) {
      cleanupUploadedFiles(req);
      return res.status(400).render('pages/error', {
        title: 'Report Unavailable',
        statusCode: 400,
        message: 'This Lost Report is closed, recovered, or unavailable for claims.'
      });
    }

    const { ownership_statement, private_identifying_feature, claimant_message } = req.body;
    const errors = [];

    const cleanStatement = String(ownership_statement || '').trim();
    if (cleanStatement.length < 15 || cleanStatement.length > 2000) {
      errors.push({ msg: 'Please explain why you believe this item is yours (15–2000 characters).' });
    }

    const cleanPrivateFeature = String(private_identifying_feature || '').trim();
    if (cleanPrivateFeature.length < 10 || cleanPrivateFeature.length > 1000) {
      errors.push({ msg: 'Please describe a private identifying feature not visible publicly (10–1000 characters).' });
    }

    const cleanMessage = claimant_message ? String(claimant_message).trim().slice(0, 1500) : null;

    if (errors.length > 0) {
      cleanupUploadedFiles(req);
      return res.status(400).render('claims/direct-owner', {
        title: `This Item Belongs to Me (${lost.case_id}) — LostFinder Bangladesh`,
        lost: privacyService.serializePublicReport(lost, 'lost'),
        formData: { ownership_statement, private_identifying_feature, claimant_message },
        errors
      });
    }

    const duplicate = await db.queryOne(
      `SELECT id, claim_code FROM claims
       WHERE lost_report_id = ? AND found_report_id IS NULL AND claimant_id = ?
         AND claim_status IN ('pending','under_review','more_info_required','accepted','approved','disputed')
       LIMIT 1`,
      [lostId, req.user.id]
    );
    if (duplicate) {
      cleanupUploadedFiles(req);
      setFlash(req, 'warning', `You already have an active claim (${duplicate.claim_code}) on this Lost Report.`);
      return res.redirect(`/claims/${duplicate.id}`);
    }

    const created = await db.transaction(async (tx) => {
      const claimCode = caseIdService.generateReferenceCode('CLM');
      const resClaim = await tx.execute(
        `INSERT INTO claims (
           claim_code, claim_type, found_report_id, lost_report_id, match_id, claimant_id,
           claim_status, ownership_statement, private_identifying_feature_encrypted, claimant_message
         ) VALUES (?, ?, NULL, ?, NULL, ?, 'pending', ?, ?, ?)`,
        [
          claimCode,
          claimWorkflow.CLAIM_TYPES.OWNER_CLAIM,
          lostId,
          req.user.id,
          cleanStatement,
          privacyService.encryptText(cleanPrivateFeature),
          cleanMessage
        ]
      );
      const claimId = resClaim.insertId;

      if (req.file) {
        const evType = req.file.mimetype === 'application/pdf' ? 'receipt' : 'photo';
        await tx.execute(
          `INSERT INTO ownership_evidence (claim_id, evidence_type, description, filename, original_name, mime_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            claimId,
            evType,
            'Supporting proof submitted via Direct Ownership Claim',
            req.file.filename,
            req.file.originalname,
            req.file.mimetype,
            req.file.size,
            req.user.id
          ]
        );
      }

      await claimWorkflow.recordStatusHistory(tx, {
        claimId,
        fromStatus: null,
        toStatus: 'pending',
        changedBy: req.user.id,
        note: 'Direct Ownership Claim submitted for human review.'
      });

      await tx.execute(
        "UPDATE lost_reports SET report_status = 'under_verification' WHERE id = ? AND report_status IN ('published','matched')",
        [lostId]
      );

      return { id: claimId, claimCode };
    });

    await notificationService.createNotification({
      userId: lost.user_id,
      type: 'new_claim',
      title: `New Ownership Claim (${created.claimCode})`,
      message: `A user submitted an ownership claim (${created.claimCode}) on your Lost Report ${lost.case_id}. Review their private identifying feature carefully in your dashboard.`,
      linkUrl: `/claims/${created.id}`,
      metadata: { claimId: created.id, claimType: claimWorkflow.CLAIM_TYPES.OWNER_CLAIM, lostReportId: lostId }
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'claim.direct_owner.create',
      entityType: 'claim',
      entityId: created.id,
      req,
      details: { claimCode: created.claimCode, lostReportId: lostId, claimType: claimWorkflow.CLAIM_TYPES.OWNER_CLAIM }
    });

    // Non-blocking background match check when a Direct Ownership Claim is submitted (Trigger 3.1 #5)
    matchingService.enqueueReportAiProcessing('lost', lostId, { notify: true }).catch(() => {});

    setFlash(req, 'success', `Ownership Claim ${created.claimCode} submitted for review! Ownership is verified manually — you will be notified of any updates.`);
    return res.redirect(`/claims/${created.id}`);
  } catch (err) {
    cleanupUploadedFiles(req);
    return next(err);
  }
}

// ============================================================================
// C. EXISTING FOUND-REPORT OWNERSHIP CLAIM (PRESERVED 100%)
// ============================================================================

async function getNewClaimForm(req, res, next) {
  try {
    const foundId = Number(req.params.foundId);
    const matchId = req.query.match_id ? Number(req.query.match_id) : null;

    const found = await db.queryOne(
      `SELECT fr.*, i.item_name, i.brand, i.model, i.color, i.description, c.name AS category_name, ds.name AS district_name
       FROM found_reports fr
       JOIN items i ON fr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON fr.district_id = ds.id
       WHERE fr.id = ? AND fr.deleted_at IS NULL`,
      [foundId]
    );

    if (!found) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Found report not found.' });
    }
    if (Number(found.user_id) === Number(req.user.id)) {
      setFlash(req, 'warning', 'You cannot submit an ownership claim on your own Found Report.');
      return res.redirect(`/found/${foundId}`);
    }
    if (['recovered', 'closed', 'rejected'].includes(found.report_status)) {
      setFlash(req, 'warning', 'This Found Report is already closed or recovered.');
      return res.redirect(`/found/${foundId}`);
    }

    const [questions] = await db.query(
      'SELECT id, question_text FROM verification_questions WHERE found_report_id = ? ORDER BY id ASC',
      [foundId]
    );

    const [myLostReports] = await db.query(
      `SELECT lr.id, lr.case_id, i.item_name
       FROM lost_reports lr JOIN items i ON lr.item_id = i.id
       WHERE lr.user_id = ? AND lr.deleted_at IS NULL AND lr.report_status NOT IN ('recovered','closed')
       ORDER BY lr.created_at DESC`,
      [req.user.id]
    );

    return res.render('claims/new', {
      title: `Submit Ownership Claim (${found.case_id}) — LostFinder Bangladesh`,
      found: privacyService.serializePublicReport(found, 'found'),
      questions,
      myLostReports,
      matchId,
      errors: []
    });
  } catch (err) {
    return next(err);
  }
}

async function createClaim(req, res, next) {
  try {
    const foundId = Number(req.params.foundId);
    if (!Number.isInteger(foundId) || foundId <= 0) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Invalid Found Report ID.' });
    }

    const { ownership_statement, additional_details, serial_or_imei_submitted, lost_report_id, match_id, evidence_type, evidence_description } = req.body;

    const found = await db.queryOne('SELECT * FROM found_reports WHERE id = ? AND deleted_at IS NULL', [foundId]);
    if (!found) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Found report not found.' });
    }
    if (Number(found.user_id) === Number(req.user.id)) {
      cleanupUploadedFiles(req);
      return res.status(400).render('pages/error', { title: 'Invalid Claim', statusCode: 400, message: 'You cannot claim your own Found Report.' });
    }
    if (['draft', 'recovered', 'closed', 'rejected'].includes(found.report_status)) {
      cleanupUploadedFiles(req);
      return res.status(400).render('pages/error', { title: 'Report Unavailable', statusCode: 400, message: 'This Found Report is closed, recovered, or unavailable for claims.' });
    }

    if (!ownership_statement || String(ownership_statement).trim().length < 15) {
      cleanupUploadedFiles(req);
      setFlash(req, 'danger', 'Please provide a clear ownership statement (at least 15 characters).');
      return res.redirect(`/claims/new/${foundId}`);
    }

    // Strict server-side ownership & relationship validation for optional lost_report_id & match_id (SEC-02 IDOR fix)
    let validatedLostReportId = null;
    if (lost_report_id !== undefined && String(lost_report_id).trim() !== '') {
      const parsedLostId = Number(lost_report_id);
      if (!Number.isInteger(parsedLostId) || parsedLostId <= 0) {
        cleanupUploadedFiles(req);
        return res.status(400).render('pages/error', { title: 'Invalid Lost Report', statusCode: 400, message: 'Invalid Lost Report reference.' });
      }
      const lostRow = await db.queryOne(
        'SELECT id, user_id, report_status FROM lost_reports WHERE id = ? AND deleted_at IS NULL',
        [parsedLostId]
      );
      if (!lostRow) {
        cleanupUploadedFiles(req);
        return res.status(404).render('pages/error', { title: 'Lost Report Not Found', statusCode: 404, message: 'Referenced Lost Report does not exist.' });
      }
      if (Number(lostRow.user_id) !== Number(req.user.id)) {
        cleanupUploadedFiles(req);
        await auditService.logAudit({
          actorId: req.user.id,
          action: 'claim.idor_blocked',
          entityType: 'lost_report',
          entityId: parsedLostId,
          req,
          status: 'failure',
          reason: 'Attempted to attach another user\'s Lost Report to a claim'
        });
        return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'You can only link your own Lost Report to an ownership claim.' });
      }
      if (['closed', 'recovered', 'rejected'].includes(lostRow.report_status)) {
        cleanupUploadedFiles(req);
        return res.status(400).render('pages/error', { title: 'Invalid Lost Report', statusCode: 400, message: 'Referenced Lost Report is already closed, recovered, or rejected.' });
      }
      validatedLostReportId = lostRow.id;
    }

    let validatedMatchId = null;
    if (match_id !== undefined && String(match_id).trim() !== '') {
      const parsedMatchId = Number(match_id);
      if (!Number.isInteger(parsedMatchId) || parsedMatchId <= 0) {
        cleanupUploadedFiles(req);
        return res.status(400).render('pages/error', { title: 'Invalid Match', statusCode: 400, message: 'Invalid match reference.' });
      }
      const matchRow = await db.queryOne(
        `SELECT m.id, m.lost_report_id, m.found_report_id, lr.user_id AS lost_user_id, lr.report_status AS lost_status
         FROM matches m
         JOIN lost_reports lr ON m.lost_report_id = lr.id
         WHERE m.id = ? AND lr.deleted_at IS NULL`,
        [parsedMatchId]
      );
      if (!matchRow) {
        cleanupUploadedFiles(req);
        return res.status(404).render('pages/error', { title: 'Match Not Found', statusCode: 404, message: 'Referenced match record does not exist.' });
      }
      if (Number(matchRow.found_report_id) !== foundId) {
        cleanupUploadedFiles(req);
        return res.status(400).render('pages/error', { title: 'Mismatched Match', statusCode: 400, message: 'The supplied match does not belong to this Found Report.' });
      }
      if (Number(matchRow.lost_user_id) !== Number(req.user.id)) {
        cleanupUploadedFiles(req);
        await auditService.logAudit({
          actorId: req.user.id,
          action: 'claim.idor_blocked',
          entityType: 'match',
          entityId: parsedMatchId,
          req,
          status: 'failure',
          reason: 'Attempted to reference another user\'s match record during claim creation'
        });
        return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'You are not authorized to reference this match record.' });
      }
      if (validatedLostReportId !== null && Number(matchRow.lost_report_id) !== validatedLostReportId) {
        cleanupUploadedFiles(req);
        return res.status(400).render('pages/error', { title: 'Mismatched Reports', statusCode: 400, message: 'The supplied match does not connect the specified Lost and Found reports.' });
      }
      if (['closed', 'recovered', 'rejected'].includes(matchRow.lost_status)) {
        cleanupUploadedFiles(req);
        return res.status(400).render('pages/error', { title: 'Invalid Match', statusCode: 400, message: 'The Lost Report associated with this match is already closed or recovered.' });
      }
      validatedMatchId = matchRow.id;
      if (validatedLostReportId === null) {
        validatedLostReportId = Number(matchRow.lost_report_id);
      }
    }

    const duplicate = await db.queryOne(
      `SELECT id FROM claims WHERE found_report_id = ? AND claimant_id = ? AND claim_status IN ('pending','under_review','more_info_required','approved','accepted','disputed')`,
      [foundId, req.user.id]
    );
    if (duplicate) {
      cleanupUploadedFiles(req);
      setFlash(req, 'warning', 'You already have an active ownership claim for this item.');
      return res.redirect(`/claims/${duplicate.id}`);
    }

    const otherClaimsRow = await db.queryOne(
      `SELECT COUNT(*) AS cnt FROM claims WHERE found_report_id = ? AND claim_status IN ('pending','under_review','more_info_required','approved','accepted','disputed')`,
      [foundId]
    );
    const hasCompetingClaims = Number(otherClaimsRow?.cnt || 0) > 0;

    const [questions] = await db.query('SELECT id, expected_answer_encrypted FROM verification_questions WHERE found_report_id = ?', [foundId]);

    const claimResult = await db.transaction(async (tx) => {
      const claimCode = caseIdService.generateReferenceCode('CLM');
      const initStatus = hasCompetingClaims ? 'disputed' : 'pending';
      const resClaim = await tx.execute(
        `INSERT INTO claims (
           claim_code, claim_type, found_report_id, lost_report_id, match_id, claimant_id,
           claim_status, ownership_statement, additional_details_encrypted, serial_or_imei_submitted_encrypted,
           is_disputed, dispute_reason
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          claimCode,
          claimWorkflow.CLAIM_TYPES.FOUND_REPORT_CLAIM,
          foundId,
          validatedLostReportId,
          validatedMatchId,
          req.user.id,
          initStatus,
          String(ownership_statement).trim(),
          privacyService.encryptText(additional_details),
          privacyService.encryptText(serial_or_imei_submitted),
          hasCompetingClaims ? 1 : 0,
          hasCompetingClaims ? 'Multiple claimants submitted ownership claims for the same found item. Requires human review.' : null
        ]
      );
      const claimId = resClaim.insertId;

      if (hasCompetingClaims) {
        await tx.execute(
          `UPDATE claims SET is_disputed = 1,
           dispute_reason = COALESCE(dispute_reason, 'Multiple claimants detected on this found report.')
           WHERE found_report_id = ? AND claim_status IN ('pending','under_review')`,
          [foundId]
        );
      }

      for (const q of questions) {
        const submittedAnswer = req.body[`answer_${q.id}`] || '';
        const expectedPlain = privacyService.decryptText(q.expected_answer_encrypted) || '';
        const hint = submittedAnswer && expectedPlain
          ? Number(((matchingService.stringSimilarity(submittedAnswer, expectedPlain) || 0) * 100).toFixed(2))
          : null;

        await tx.execute(
          `INSERT INTO verification_answers (claim_id, question_id, answer_encrypted, similarity_hint)
           VALUES (?, ?, ?, ?)`,
          [claimId, q.id, privacyService.encryptText(submittedAnswer || 'Not answered'), hint]
        );
      }

      const files = Array.isArray(req.files) ? req.files : [];
      for (const file of files) {
        await tx.execute(
          `INSERT INTO ownership_evidence (claim_id, evidence_type, description, filename, original_name, mime_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            claimId,
            ['receipt', 'photo', 'serial_proof', 'id_match', 'other'].includes(evidence_type) ? evidence_type : 'photo',
            evidence_description ? String(evidence_description).trim().slice(0, 450) : null,
            file.filename,
            file.originalname,
            file.mimetype,
            file.size,
            req.user.id
          ]
        );
      }

      await claimWorkflow.recordStatusHistory(tx, {
        claimId,
        fromStatus: null,
        toStatus: initStatus,
        changedBy: req.user.id,
        note: hasCompetingClaims ? 'Claim submitted (flagged disputed due to competing claims).' : 'Ownership claim submitted for verification.'
      });

      await tx.execute(
        "UPDATE found_reports SET report_status = 'under_verification' WHERE id = ? AND report_status IN ('published','matched')",
        [foundId]
      );

      if (validatedMatchId) {
        await tx.execute("UPDATE matches SET status = 'claimed' WHERE id = ?", [validatedMatchId]);
      }

      return { id: claimId, claimCode };
    });

    await notificationService.createNotification({
      userId: found.user_id,
      type: 'new_claim',
      title: `New Ownership Claim (${claimResult.claimCode})`,
      message: hasCompetingClaims
        ? `Another claimant submitted claim ${claimResult.claimCode} for ${found.case_id}. Because multiple claims exist, this case is flagged for careful verification.`
        : `A user submitted ownership claim ${claimResult.claimCode} for your Found Report ${found.case_id}. Please review their verification answers.`,
      linkUrl: `/claims/${claimResult.id}`
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'claim.create',
      entityType: 'claim',
      entityId: claimResult.id,
      req,
      details: { claimCode: claimResult.claimCode, foundId, hasCompetingClaims }
    });

    setFlash(req, 'success', `Ownership claim ${claimResult.claimCode} submitted for verification!`);
    return res.redirect(`/claims/${claimResult.id}`);
  } catch (err) {
    cleanupUploadedFiles(req);
    return next(err);
  }
}

// ============================================================================
// D. LISTING, DETAIL, MANAGEMENT ACTIONS, MORE-INFO RESPONSE & CANCELLATION
// ============================================================================

async function listMyClaims(req, res, next) {
  try {
    const userId = req.user.id;
    const [submitted] = await db.query(
      `SELECT cl.*,
              COALESCE(fr.case_id, lr.case_id) AS target_case_id,
              COALESCE(fi.item_name, li.item_name) AS item_name,
              COALESCE(fds.name, lds.name) AS district_name,
              CASE WHEN cl.found_report_id IS NOT NULL THEN 'found' ELSE 'lost' END AS target_type
       FROM claims cl
       LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
       LEFT JOIN items fi ON fr.item_id = fi.id
       LEFT JOIN districts fds ON fr.district_id = fds.id
       LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
       LEFT JOIN items li ON lr.item_id = li.id
       LEFT JOIN districts lds ON lr.district_id = lds.id
       WHERE cl.claimant_id = ?
       ORDER BY cl.created_at DESC`,
      [userId]
    );

    const [received] = await db.query(
      `SELECT cl.*,
              COALESCE(fr.case_id, lr.case_id) AS target_case_id,
              COALESCE(fi.item_name, li.item_name) AS item_name,
              u.full_name AS claimant_name,
              u.is_email_verified AS claimant_email_verified,
              u.is_phone_verified AS claimant_phone_verified,
              CASE WHEN cl.found_report_id IS NOT NULL THEN 'found' ELSE 'lost' END AS target_type
       FROM claims cl
       LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
       LEFT JOIN items fi ON fr.item_id = fi.id
       LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
       LEFT JOIN items li ON lr.item_id = li.id
       JOIN users u ON cl.claimant_id = u.id
       WHERE fr.user_id = ? OR (cl.found_report_id IS NULL AND lr.user_id = ?)
       ORDER BY cl.created_at DESC`,
      [userId, userId]
    );

    return res.render('claims/index', {
      title: 'Claims & Ownership Verification — LostFinder Bangladesh',
      submitted,
      received
    });
  } catch (err) {
    return next(err);
  }
}

async function getClaimDetail(req, res, next) {
  try {
    const claimId = Number(req.params.id);
    if (!Number.isInteger(claimId) || claimId <= 0) {
      return res.status(404).render('pages/error', { title: 'Claim Not Found', statusCode: 404, message: 'Ownership claim not found.' });
    }

    const claim = await fetchFullClaimRow(claimId);
    if (!claim) {
      return res.status(404).render('pages/error', { title: 'Claim Not Found', statusCode: 404, message: 'Ownership claim not found.' });
    }

    const parties = claimWorkflow.resolveClaimParties(claim);
    const isClaimant = Number(req.user.id) === parties.claimantId;
    const isReportOwner = Number(req.user.id) === parties.reportOwnerId;
    const isStaff = isStaffRole(req.user);
    const isAdmin = isAdminRole(req.user);

    // Strict server-side authorization
    if (!isClaimant && !isReportOwner && !isStaff) {
      return res.status(403).render('pages/error', {
        title: 'Access Denied',
        statusCode: 403,
        message: 'Private claim records are restricted to authorized participants.'
      });
    }

    const canReview = isReportOwner || isStaff;

    const [answerRows] = claim.found_report_id
      ? await db.query(
          `SELECT va.*, vq.question_text, vq.expected_answer_encrypted
           FROM verification_answers va
           JOIN verification_questions vq ON va.question_id = vq.id
           WHERE va.claim_id = ? ORDER BY va.id ASC`,
          [claimId]
        )
      : [[]];

    // NEVER reveal finder's expected_answer to claimant!
    const answers = answerRows.map((a) => ({
      id: a.id,
      question_text: a.question_text,
      claimant_answer: privacyService.decryptText(a.answer_encrypted),
      expected_answer: canReview ? privacyService.decryptText(a.expected_answer_encrypted) : null,
      similarity_hint: canReview ? a.similarity_hint : null,
      reviewer_assessment: a.reviewer_assessment
    }));

    let finderPrivateDetails = null;
    if (canReview && claim.found_report_id) {
      const priv = await db.queryOne('SELECT * FROM private_item_details WHERE found_report_id = ?', [claim.found_report_id]);
      if (priv) {
        finderPrivateDetails = {
          hidden_characteristics: privacyService.decryptText(priv.hidden_characteristics_encrypted),
          private_markings: privacyService.decryptText(priv.private_markings_encrypted),
          serial_or_imei: privacyService.decryptText(priv.serial_or_imei_encrypted),
          internal_details: privacyService.decryptText(priv.internal_details_encrypted),
          verification_notes: privacyService.decryptText(priv.verification_notes_encrypted)
        };
      }
    }

    const [evidence] = await db.query('SELECT * FROM ownership_evidence WHERE claim_id = ? ORDER BY id ASC', [claimId]);

    const [competingClaims] = canReview
      ? (parties.isDirectLostClaim
          ? await db.query(
              `SELECT cl.id, cl.claim_code, cl.claim_type, cl.claim_status, cl.created_at, u.full_name AS claimant_name
               FROM claims cl JOIN users u ON cl.claimant_id = u.id
               WHERE cl.lost_report_id = ? AND cl.found_report_id IS NULL AND cl.id <> ?
               ORDER BY cl.created_at DESC`,
              [claim.lost_report_id, claimId]
            )
          : await db.query(
              `SELECT cl.id, cl.claim_code, cl.claim_type, cl.claim_status, cl.created_at, u.full_name AS claimant_name
               FROM claims cl JOIN users u ON cl.claimant_id = u.id
               WHERE cl.found_report_id = ? AND cl.id <> ?
               ORDER BY cl.created_at DESC`,
              [claim.found_report_id, claimId]
            ))
      : [[]];

    const [statusHistory] = await db.query(
      `SELECT h.*, u.full_name AS changed_by_name
       FROM claim_status_history h
       JOIN users u ON h.changed_by = u.id
       WHERE h.claim_id = ?
       ORDER BY h.created_at ASC, h.id ASC`,
      [claimId]
    );

    const conversation = await db.queryOne('SELECT id FROM conversations WHERE claim_id = ? LIMIT 1', [claimId]);
    const handover = await db.queryOne('SELECT * FROM handover_records WHERE claim_id = ? ORDER BY id DESC LIMIT 1', [claimId]);

    const handoverView = handover
      ? {
          ...handover,
          meeting_location: privacyService.decryptText(handover.meeting_location_encrypted),
          notes: privacyService.decryptText(handover.notes_encrypted)
        }
      : null;

    const isHandoverOwner = Number(req.user.id) === parties.handoverOwnerId;
    const isHandoverFinder = Number(req.user.id) === parties.handoverFinderId;

    return res.render('claims/detail', {
      title: `Claim ${claim.claim_code} — LostFinder Bangladesh`,
      claim: {
        ...claim,
        additional_details: privacyService.decryptText(claim.additional_details_encrypted),
        serial_or_imei_submitted: privacyService.decryptText(claim.serial_or_imei_submitted_encrypted),
        private_identifying_feature: privacyService.decryptText(claim.private_identifying_feature_encrypted),
        // CRITICAL: internal_notes are STRICTLY hidden from the claimant!
        internal_notes: canReview ? privacyService.decryptText(claim.internal_notes_encrypted) : null
      },
      parties,
      isClaimant,
      isFinder: isReportOwner,
      isReportOwner,
      isHandoverOwner,
      isHandoverFinder,
      isAdmin,
      isStaff,
      canReview,
      canSeePrivateFinderData: canReview,
      answers,
      finderPrivateDetails,
      evidence,
      competingClaims,
      statusHistory,
      conversation,
      handover: handoverView
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Direct Claim Management Action Endpoint (Review, Request More Info, Accept, Reject).
 * Strictly enforces Report Owner / Staff authorization, valid state transitions,
 * rejection reason requirement, and private encrypted internal notes.
 */
async function handleDirectClaimAction(req, res, next) {
  try {
    const claimId = Number(req.params.id);
    if (!Number.isInteger(claimId) || claimId <= 0) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const claim = await fetchFullClaimRow(claimId);
    if (!claim) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const parties = claimWorkflow.resolveClaimParties(claim);
    const isReportOwner = Number(req.user.id) === parties.reportOwnerId;
    const isStaff = isStaffRole(req.user);

    if (!isReportOwner && !isStaff) {
      await auditService.logAudit({
        actorId: req.user.id,
        action: 'claim.action.unauthorized',
        entityType: 'claim',
        entityId: claimId,
        req,
        status: 'failure',
        reason: 'Unauthorized user attempted to manage claim'
      });
      return res.status(403).render('pages/error', {
        title: 'Forbidden',
        statusCode: 403,
        message: 'Only the original report owner or an authorized administrator/moderator can manage this claim.'
      });
    }

    const action = String(req.body.action || '').trim().toLowerCase();
    const actionToStatus = {
      review: 'under_review',
      request_more_info: 'more_info_required',
      accept: 'accepted',
      reject: 'rejected'
    };

    const nextStatus = actionToStatus[action];
    if (!nextStatus) {
      return res.status(400).render('pages/error', { title: 'Invalid Action', statusCode: 400, message: 'Unsupported claim action.' });
    }

    if (!claimWorkflow.canTransition(claim.claim_status, nextStatus)) {
      setFlash(req, 'warning', `Cannot transition claim ${claim.claim_code} from "${claim.claim_status.replace(/_/g, ' ')}" to "${nextStatus.replace(/_/g, ' ')}".`);
      return res.status(400).render('pages/error', {
        title: 'Invalid Status Transition',
        statusCode: 400,
        message: `Claim ${claim.claim_code} cannot transition from ${claim.claim_status.toUpperCase()} to ${nextStatus.toUpperCase()}.`
      });
    }

    if (claim.is_disputed && nextStatus === 'accepted' && !isStaff) {
      setFlash(req, 'warning', 'Disputed claims require administrator or moderator approval.');
      return res.redirect(`/claims/${claimId}`);
    }

    const moreInfoNote = req.body.more_info_request_note ? String(req.body.more_info_request_note).trim().slice(0, 480) : null;
    const rejectionReason = req.body.rejection_reason ? String(req.body.rejection_reason).trim().slice(0, 480) : null;
    const internalNotes = req.body.internal_notes ? String(req.body.internal_notes).trim().slice(0, 1000) : null;

    if (action === 'request_more_info' && (!moreInfoNote || moreInfoNote.length < 8)) {
      setFlash(req, 'danger', 'Please specify what additional information or proof you need (at least 8 characters).');
      return res.redirect(`/claims/${claimId}`);
    }
    if (action === 'reject' && (!rejectionReason || rejectionReason.length < 5)) {
      setFlash(req, 'danger', 'Please provide a clear rejection reason (at least 5 characters).');
      return res.redirect(`/claims/${claimId}`);
    }

    // Encrypt optional internal notes (preserve existing if not overwritten)
    const encryptedInternal = internalNotes !== null && internalNotes !== ''
      ? privacyService.encryptText(internalNotes)
      : claim.internal_notes_encrypted;

    let historyNote = null;
    if (action === 'review') historyNote = 'Claim placed under review by report owner/reviewer.';
    else if (action === 'request_more_info') historyNote = `More information requested: ${moreInfoNote}`;
    else if (action === 'accept') historyNote = 'Claim accepted. Ready to coordinate safe handover (item is NOT marked recovered until handover is confirmed).';
    else if (action === 'reject') historyNote = `Claim rejected. Reason: ${rejectionReason}`;

    await db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE claims
         SET claim_status = ?, reviewer_id = ?, reviewed_at = NOW(),
             internal_notes_encrypted = ?,
             rejection_reason = CASE WHEN ? = 'rejected' THEN ? ELSE rejection_reason END,
             more_info_request_note = CASE WHEN ? = 'more_info_required' THEN ? ELSE more_info_request_note END,
             updated_at = NOW()
         WHERE id = ?`,
        [
          nextStatus,
          req.user.id,
          encryptedInternal,
          nextStatus,
          rejectionReason,
          nextStatus,
          moreInfoNote,
          claimId
        ]
      );

      await claimWorkflow.recordStatusHistory(tx, {
        claimId,
        fromStatus: claim.claim_status,
        toStatus: nextStatus,
        changedBy: req.user.id,
        note: historyNote
      });

      if (nextStatus === 'accepted') {
        const existingConv = await tx.queryOne('SELECT id FROM conversations WHERE claim_id = ?', [claimId]);
        if (!existingConv) {
          await tx.execute(
            `INSERT INTO conversations (found_report_id, lost_report_id, claim_id, participant_one_id, participant_two_id, status)
             VALUES (?, ?, ?, ?, ?, 'active')`,
            [claim.found_report_id || null, claim.lost_report_id || null, claimId, parties.reportOwnerId, parties.claimantId]
          );
        }
      }
    });

    // Notify claimant (NEVER include internal_notes!)
    if (nextStatus === 'under_review') {
      await notificationService.createNotification({
        userId: parties.claimantId,
        type: 'claim_under_review',
        title: `Claim Under Review (${claim.claim_code})`,
        message: `Your claim ${claim.claim_code} for ${parties.targetCaseId} is now being reviewed.`,
        linkUrl: `/claims/${claimId}`
      });
    } else if (nextStatus === 'more_info_required') {
      await notificationService.createNotification({
        userId: parties.claimantId,
        type: 'claim_more_info',
        title: `More Information Requested (${claim.claim_code})`,
        message: `The report owner requested additional details for claim ${claim.claim_code}: ${moreInfoNote}`,
        linkUrl: `/claims/${claimId}`
      });
    } else if (nextStatus === 'accepted') {
      await notificationService.createNotification({
        userId: parties.claimantId,
        type: 'claim_approved',
        title: `Claim Accepted (${claim.claim_code})`,
        message: `Your claim ${claim.claim_code} for ${parties.targetCaseId} has been accepted! Use secure chat to coordinate a safe public handover.`,
        linkUrl: `/claims/${claimId}`,
        sendEmailCopy: true
      });
    } else if (nextStatus === 'rejected') {
      await notificationService.createNotification({
        userId: parties.claimantId,
        type: 'claim_rejected',
        title: `Claim Rejected (${claim.claim_code})`,
        message: `Your claim ${claim.claim_code} was rejected. Reason: ${rejectionReason}`,
        linkUrl: `/claims/${claimId}`
      });
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: `claim.${action}`,
      entityType: 'claim',
      entityId: claimId,
      req,
      details: { fromStatus: claim.claim_status, toStatus: nextStatus, hasInternalNotes: Boolean(internalNotes) }
    });

    setFlash(req, 'success', `Claim ${claim.claim_code} updated to ${nextStatus.replace(/_/g, ' ').toUpperCase()}.`);
    return res.redirect(`/claims/${claimId}`);
  } catch (err) {
    return next(err);
  }
}

/**
 * Claimant responds to a MORE_INFO_REQUIRED request (optionally attaching additional proof).
 * Transitions MORE_INFO_REQUIRED -> UNDER_REVIEW.
 */
async function respondMoreInfo(req, res, next) {
  try {
    const claimId = Number(req.params.id);
    if (!Number.isInteger(claimId) || claimId <= 0) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const claim = await fetchFullClaimRow(claimId);
    if (!claim) {
      cleanupUploadedFiles(req);
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const parties = claimWorkflow.resolveClaimParties(claim);
    if (Number(req.user.id) !== parties.claimantId) {
      cleanupUploadedFiles(req);
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Only the claimant can submit requested follow-up information.' });
    }

    if (claim.claim_status !== 'more_info_required') {
      cleanupUploadedFiles(req);
      return res.status(400).render('pages/error', { title: 'Invalid State', statusCode: 400, message: 'Additional information is not currently requested for this claim.' });
    }

    const responseText = String(req.body.more_info_response || '').trim();
    if (responseText.length < 5 || responseText.length > 1500) {
      cleanupUploadedFiles(req);
      setFlash(req, 'danger', 'Please provide a clear response (at least 5 characters).');
      return res.redirect(`/claims/${claimId}`);
    }

    await db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE claims
         SET more_info_response = ?, claim_status = 'under_review', updated_at = NOW()
         WHERE id = ?`,
        [responseText, claimId]
      );

      if (req.file) {
        const evType = req.file.mimetype === 'application/pdf' ? 'receipt' : 'photo';
        await tx.execute(
          `INSERT INTO ownership_evidence (claim_id, evidence_type, description, filename, original_name, mime_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            claimId,
            evType,
            'Additional evidence submitted in response to owner request',
            req.file.filename,
            req.file.originalname,
            req.file.mimetype,
            req.file.size,
            req.user.id
          ]
        );
      }

      await claimWorkflow.recordStatusHistory(tx, {
        claimId,
        fromStatus: 'more_info_required',
        toStatus: 'under_review',
        changedBy: req.user.id,
        note: 'Claimant submitted requested follow-up information.'
      });
    });

    await notificationService.createNotification({
      userId: parties.reportOwnerId,
      type: 'claim_under_review',
      title: `Additional Info Received (${claim.claim_code})`,
      message: `The claimant responded with additional details for claim ${claim.claim_code}. Please review.`,
      linkUrl: `/claims/${claimId}`
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'claim.more_info_submitted',
      entityType: 'claim',
      entityId: claimId,
      req,
      details: { attachedFile: Boolean(req.file) }
    });

    setFlash(req, 'success', 'Your additional information has been sent to the report owner for review.');
    return res.redirect(`/claims/${claimId}`);
  } catch (err) {
    cleanupUploadedFiles(req);
    return next(err);
  }
}

/**
 * Claimant (or Staff) cancels an active pre-acceptance claim.
 * Rejected, accepted, completed, and already-cancelled claims cannot be cancelled here.
 */
async function cancelClaim(req, res, next) {
  try {
    const claimId = Number(req.params.id);
    if (!Number.isInteger(claimId) || claimId <= 0) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const claim = await fetchFullClaimRow(claimId);
    if (!claim) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const parties = claimWorkflow.resolveClaimParties(claim);
    const isClaimant = Number(req.user.id) === parties.claimantId;
    const isStaff = isStaffRole(req.user);

    if (!isClaimant && !isStaff) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Only the claimant or an administrator can cancel this claim.' });
    }

    if (!claimWorkflow.CANCELLABLE_STATUSES.has(claim.claim_status)) {
      return res.status(400).render('pages/error', {
        title: 'Cannot Cancel Claim',
        statusCode: 400,
        message: `Claims in "${claim.claim_status.replace(/_/g, ' ')}" status cannot be cancelled.`
      });
    }

    const reason = req.body.cancel_reason ? String(req.body.cancel_reason).trim().slice(0, 300) : 'Cancelled by claimant';

    await db.transaction(async (tx) => {
      await tx.execute("UPDATE claims SET claim_status = 'cancelled', updated_at = NOW() WHERE id = ?", [claimId]);
      await claimWorkflow.recordStatusHistory(tx, {
        claimId,
        fromStatus: claim.claim_status,
        toStatus: 'cancelled',
        changedBy: req.user.id,
        note: reason
      });
    });

    await notificationService.createNotification({
      userId: parties.reportOwnerId,
      type: 'claim_cancelled',
      title: `Claim Cancelled (${claim.claim_code})`,
      message: `Claim ${claim.claim_code} on ${parties.targetCaseId} was cancelled.`,
      linkUrl: `/claims/${claimId}`
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'claim.cancel',
      entityType: 'claim',
      entityId: claimId,
      req,
      details: { fromStatus: claim.claim_status, reason }
    });

    setFlash(req, 'info', `Claim ${claim.claim_code} has been cancelled.`);
    return res.redirect(`/claims/${claimId}`);
  } catch (err) {
    return next(err);
  }
}

/**
 * Legacy Found-Report Review Decision endpoint (preserved for existing Found-Report claims & tests).
 */
async function reviewClaimDecision(req, res, next) {
  try {
    const claimId = Number(req.params.id);
    const { decision, reviewer_notes, dispute_reason } = req.body;
    const allowedDecisions = ['under_review', 'more_info_required', 'approved', 'accepted', 'rejected', 'disputed'];

    if (!allowedDecisions.includes(decision)) {
      setFlash(req, 'danger', 'Invalid verification decision.');
      return res.redirect(`/claims/${claimId}`);
    }

    const claim = await fetchFullClaimRow(claimId);
    if (!claim) return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });

    const parties = claimWorkflow.resolveClaimParties(claim);
    const isOwnerOrFinder = Number(req.user.id) === parties.reportOwnerId;
    const isAdmin = isAdminRole(req.user);
    const isStaff = isStaffRole(req.user);

    if (!isOwnerOrFinder && !isStaff) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Only the report owner/finder or an authorized administrator can review claims.' });
    }

    if (claim.is_disputed && ['approved', 'accepted'].includes(decision) && !isAdmin) {
      setFlash(req, 'warning', 'This claim is disputed (multiple claimants or flagged conflict). An administrator must resolve and approve disputed claims.');
      return res.redirect(`/claims/${claimId}`);
    }

    if (claimWorkflow.TERMINAL_STATUSES.has(claim.claim_status)) {
      return res.status(400).render('pages/error', { title: 'Claim Finalized', statusCode: 400, message: 'Finalized claims cannot be modified.' });
    }

    let createdConvId = null;

    await db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE claims
         SET claim_status = ?, reviewer_id = ?, reviewer_notes = ?, reviewed_at = NOW(),
             is_disputed = CASE WHEN ? = 'disputed' THEN 1 ELSE is_disputed END,
             dispute_reason = CASE WHEN ? = 'disputed' THEN ? ELSE dispute_reason END
         WHERE id = ?`,
        [decision, req.user.id, reviewer_notes ? String(reviewer_notes).trim() : null, decision, decision, dispute_reason || claim.dispute_reason, claimId]
      );

      await claimWorkflow.recordStatusHistory(tx, {
        claimId,
        fromStatus: claim.claim_status,
        toStatus: decision,
        changedBy: req.user.id,
        note: reviewer_notes ? String(reviewer_notes).trim().slice(0, 480) : `Status updated to ${decision}.`
      });

      if (['approved', 'accepted'].includes(decision)) {
        const existingConv = await tx.queryOne('SELECT id FROM conversations WHERE claim_id = ?', [claimId]);
        if (!existingConv) {
          const convRes = await tx.execute(
            `INSERT INTO conversations (found_report_id, lost_report_id, claim_id, participant_one_id, participant_two_id, status)
             VALUES (?, ?, ?, ?, ?, 'active')`,
            [claim.found_report_id || null, claim.lost_report_id || null, claimId, parties.claimantId, parties.reportOwnerId]
          );
          createdConvId = convRes.insertId;
        } else {
          createdConvId = existingConv.id;
        }
      }
    });

    if (['approved', 'accepted'].includes(decision)) {
      await notificationService.createNotification({
        userId: parties.claimantId,
        type: 'claim_approved',
        title: `Ownership Claim Approved (${claim.claim_code})`,
        message: `Your ownership claim for ${parties.targetCaseId} has been approved! You can now use secure chat and arrange a safe handover.`,
        linkUrl: `/claims/${claimId}`,
        sendEmailCopy: true
      });
    } else if (decision === 'rejected') {
      await notificationService.createNotification({
        userId: parties.claimantId,
        type: 'claim_rejected',
        title: `Ownership Claim Rejected (${claim.claim_code})`,
        message: `Your claim ${claim.claim_code} was not approved. ${reviewer_notes ? `Note: ${reviewer_notes}` : ''}`,
        linkUrl: `/claims/${claimId}`
      });
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: `claim.${decision}`,
      entityType: 'claim',
      entityId: claimId,
      req,
      details: { reviewer_notes, createdConvId }
    });

    setFlash(req, 'success', `Claim ${claim.claim_code} updated to "${decision.replace(/_/g, ' ')}".`);
    return res.redirect(`/claims/${claimId}`);
  } catch (err) {
    return next(err);
  }
}

/**
 * Access-controlled private file streaming for evidence & private found-report images.
 * Supports BOTH Found-Report claims and Direct Lost-Report claims with strict authorization.
 */
async function servePrivateFile(req, res, next) {
  try {
    const kind = req.params.kind; // 'evidence' | 'item_image'
    const id = Number(req.params.id);
    const isStaff = isStaffRole(req.user);

    let record = null;
    if (kind === 'evidence') {
      record = await db.queryOne(
        `SELECT oe.filename, oe.original_name, oe.mime_type,
                cl.claimant_id, fr.user_id AS finder_id, lr.user_id AS lost_owner_id
         FROM ownership_evidence oe
         JOIN claims cl ON oe.claim_id = cl.id
         LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
         LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
         WHERE oe.id = ?`,
        [id]
      );
      if (!record) return res.status(404).json({ error: 'File not found.' });
      const uid = Number(req.user.id);
      const allowed =
        isStaff ||
        uid === Number(record.claimant_id) ||
        (record.finder_id && uid === Number(record.finder_id)) ||
        (record.lost_owner_id && uid === Number(record.lost_owner_id));
      if (!allowed) {
        return res.status(403).json({ error: 'Forbidden: unauthorized access to private claim evidence.' });
      }
    } else if (kind === 'item_image') {
      record = await db.queryOne(
        `SELECT im.filename, im.original_name, im.mime_type, im.uploaded_by
         FROM item_images im
         WHERE im.id = ? AND im.storage_zone = 'private'`,
        [id]
      );
      if (!record) return res.status(404).json({ error: 'File not found.' });
      if (!isStaff && Number(req.user.id) !== Number(record.uploaded_by)) {
        return res.status(403).json({ error: 'Forbidden: private finder image is restricted to the finder and administrators.' });
      }
    } else {
      return res.status(400).json({ error: 'Invalid file type.' });
    }

    const safeName = sanitizeFilenameForPath(record.filename);
    if (!safeName) return res.status(400).json({ error: 'Invalid filename.' });

    const resolvedPath = path.resolve(env.uploads.privateDir, safeName);
    if (!resolvedPath.startsWith(path.resolve(env.uploads.privateDir))) {
      return res.status(403).json({ error: 'Path traversal blocked.' });
    }
    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: 'File missing on disk.' });
    }

    res.setHeader('Content-Type', record.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(record.original_name).replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.sendFile(resolvedPath);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getDirectFoundClaimForm,
  createDirectFoundClaim,
  getDirectOwnerClaimForm,
  createDirectOwnerClaim,
  getNewClaimForm,
  createClaim,
  listMyClaims,
  getClaimDetail,
  handleDirectClaimAction,
  respondMoreInfo,
  cancelClaim,
  reviewClaimDecision,
  servePrivateFile
};
