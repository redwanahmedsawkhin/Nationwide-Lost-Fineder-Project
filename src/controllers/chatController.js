'use strict';

const db = require('../config/database');
const { setFlash, isAdminRole } = require('../middleware/auth');
const { sanitizeRedirectUrl } = require('../utils/safeRedirect');
const privacyService = require('../services/privacyService');
const caseIdService = require('../services/caseIdService');
const notificationService = require('../services/notificationService');
const aiService = require('../services/aiService');
const auditService = require('../services/auditService');
const claimWorkflow = require('../services/claimWorkflowService');
const contributionService = require('../services/contributionService');
const reportLifecycle = require('../services/reportLifecycleService');

let ioInstance = null;
function bindSocketIo(io) {
  ioInstance = io;
}

async function isBlockedBetween(userA, userB) {
  const row = await db.queryOne(
    `SELECT id FROM user_blocks
     WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1`,
    [userA, userB, userB, userA]
  );
  return Boolean(row);
}

async function canAccessConversation(conversationId, user) {
  const conv = await db.queryOne(
    `SELECT c.*, u1.full_name AS p1_name, u2.full_name AS p2_name,
            fr.case_id AS found_case_id, lr.case_id AS lost_case_id, cl.claim_code, cl.claim_status
     FROM conversations c
     JOIN users u1 ON c.participant_one_id = u1.id
     JOIN users u2 ON c.participant_two_id = u2.id
     LEFT JOIN found_reports fr ON c.found_report_id = fr.id
     LEFT JOIN lost_reports lr ON c.lost_report_id = lr.id
     LEFT JOIN claims cl ON c.claim_id = cl.id
     WHERE c.id = ?`,
    [conversationId]
  );
  if (!conv) return null;
  const isParticipant =
    Number(conv.participant_one_id) === Number(user.id) ||
    Number(conv.participant_two_id) === Number(user.id);
  const isAdmin = isAdminRole(user);
  if (!isParticipant && !isAdmin) return false;
  return conv;
}

async function listConversations(req, res, next) {
  try {
    const userId = req.user.id;
    const [conversations] = await db.query(
      `SELECT c.*,
              u1.full_name AS p1_name, u2.full_name AS p2_name,
              COALESCE(fr.case_id, lr.case_id) AS found_case_id, lr.case_id AS lost_case_id, cl.claim_code,
              (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message,
              (SELECT created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message_at,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> ? AND m.is_read = 0) AS unread_count
       FROM conversations c
       JOIN users u1 ON c.participant_one_id = u1.id
       JOIN users u2 ON c.participant_two_id = u2.id
       LEFT JOIN found_reports fr ON c.found_report_id = fr.id
       LEFT JOIN lost_reports lr ON c.lost_report_id = lr.id
       LEFT JOIN claims cl ON c.claim_id = cl.id
       WHERE c.participant_one_id = ? OR c.participant_two_id = ?
       ORDER BY c.updated_at DESC`,
      [userId, userId, userId]
    );

    return res.render('chat/index', {
      title: 'Secure Messages — LostFinder Bangladesh',
      conversations
    });
  } catch (err) {
    return next(err);
  }
}

async function startConversationForClaim(req, res, next) {
  try {
    const claimId = Number(req.params.claimId);
    const claim = await db.queryOne(
      `SELECT cl.*, fr.user_id AS finder_id, lr.user_id AS lost_owner_id,
              fr.case_id AS found_case_id, lr.case_id AS lost_case_id
       FROM claims cl
       LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
       LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
       WHERE cl.id = ?`,
      [claimId]
    );
    if (!claim) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const parties = claimWorkflow.resolveClaimParties(claim);
    const isParticipant = Number(req.user.id) === parties.claimantId || Number(req.user.id) === parties.reportOwnerId;
    if (!isParticipant && !isAdminRole(req.user)) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Unauthorized to open chat for this case.' });
    }

    let conv = await db.queryOne('SELECT id FROM conversations WHERE claim_id = ? LIMIT 1', [claimId]);
    if (!conv) {
      const resConv = await db.execute(
        `INSERT INTO conversations (found_report_id, lost_report_id, claim_id, participant_one_id, participant_two_id, status)
         VALUES (?, ?, ?, ?, ?, 'active')`,
        [claim.found_report_id || null, claim.lost_report_id || null, claimId, parties.reportOwnerId, parties.claimantId]
      );
      conv = { id: resConv.insertId };
    }

    return res.redirect(`/chat/${conv.id}`);
  } catch (err) {
    return next(err);
  }
}

async function getConversationDetail(req, res, next) {
  try {
    const convId = Number(req.params.id);
    const conv = await canAccessConversation(convId, req.user);
    if (conv === null) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Conversation not found.' });
    }
    if (conv === false) {
      return res.status(403).render('pages/error', { title: 'Access Denied', statusCode: 403, message: 'You are not an authorized participant in this conversation.' });
    }

    // Mark incoming messages as read
    await db.execute(
      `UPDATE messages SET is_read = 1, read_at = NOW() WHERE conversation_id = ? AND sender_id <> ? AND is_read = 0`,
      [convId, req.user.id]
    );

    const [messages] = await db.query(
      `SELECT m.*, u.full_name AS sender_name
       FROM messages m JOIN users u ON m.sender_id = u.id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC, m.id ASC`,
      [convId]
    );

    const otherUserId = Number(conv.participant_one_id) === Number(req.user.id)
      ? conv.participant_two_id
      : conv.participant_one_id;
    const otherUserName = Number(conv.participant_one_id) === Number(req.user.id)
      ? conv.p2_name
      : conv.p1_name;
    const blocked = await isBlockedBetween(req.user.id, otherUserId);

    return res.render('chat/room', {
      title: `Secure Chat — ${conv.claim_code || conv.found_case_id || 'Case'}`,
      conversation: conv,
      messages,
      otherUserId,
      otherUserName,
      blocked
    });
  } catch (err) {
    return next(err);
  }
}

async function sendMessageInternal({ conversationId, sender, body }) {
  const conv = await canAccessConversation(conversationId, sender);
  if (!conv) {
    const err = new Error('Unauthorized access to this conversation.');
    err.statusCode = 403;
    throw err;
  }

  const trimmed = String(body || '').trim();
  if (!trimmed || trimmed.length > 2000) {
    const err = new Error('Message must be between 1 and 2000 characters.');
    err.statusCode = 400;
    throw err;
  }

  const recipientId = Number(conv.participant_one_id) === Number(sender.id)
    ? conv.participant_two_id
    : conv.participant_one_id;

  if (await isBlockedBetween(sender.id, recipientId)) {
    const err = new Error('Messaging is disabled because one participant has blocked the other.');
    err.statusCode = 403;
    throw err;
  }

  const scamScan = aiService.scanMessageForScamSignals(trimmed);
  const resMsg = await db.execute(
    `INSERT INTO messages (conversation_id, sender_id, body, is_flagged, flag_reason)
     VALUES (?, ?, ?, ?, ?)`,
    [conversationId, sender.id, trimmed, scamScan.flagged ? 1 : 0, scamScan.reason]
  );

  await db.execute('UPDATE conversations SET updated_at = NOW() WHERE id = ?', [conversationId]);

  if (scamScan.flagged) {
    await db.execute(
      `INSERT INTO fraud_flags (entity_type, entity_id, user_id, flag_type, severity, details, ai_generated, status)
       VALUES ('message', ?, ?, 'suspicious_message_pattern', 'high', ?, 1, 'open')`,
      [resMsg.insertId, sender.id, scamScan.reason]
    );
  }

  const message = await db.queryOne(
    `SELECT m.*, u.full_name AS sender_name FROM messages m JOIN users u ON m.sender_id = u.id WHERE m.id = ?`,
    [resMsg.insertId]
  );

  if (ioInstance) {
    ioInstance.to(`conv:${conversationId}`).emit('chat:message', {
      id: message.id,
      conversation_id: conversationId,
      sender_id: message.sender_id,
      sender_name: message.sender_name,
      body: message.body,
      is_flagged: Boolean(message.is_flagged),
      created_at: message.created_at
    });
  }

  await notificationService.createNotification({
    userId: recipientId,
    type: 'new_message',
    title: 'New Secure Message',
    message: `${sender.full_name.split(' ')[0]} sent you a message regarding ${conv.claim_code || conv.found_case_id || 'your case'}.`,
    linkUrl: `/chat/${conversationId}`
  });

  return message;
}

async function postSendMessage(req, res, next) {
  try {
    const convId = Number(req.params.id);
    const message = await sendMessageInternal({
      conversationId: convId,
      sender: req.user,
      body: req.body.body
    });

    if (req.accepts('json') === 'json' && req.get('X-Requested-With') === 'fetch') {
      return res.status(201).json({ message });
    }
    return res.redirect(`/chat/${convId}`);
  } catch (err) {
    if (req.get('X-Requested-With') === 'fetch') {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
    setFlash(req, 'danger', err.message);
    const safeConvId = Number.isInteger(Number(req.params.id)) && Number(req.params.id) > 0 ? Number(req.params.id) : null;
    return res.redirect(safeConvId ? `/chat/${safeConvId}` : '/chat');
  }
}

async function postBlockUser(req, res, next) {
  try {
    const blockedId = Number(req.body.blocked_user_id);
    const reason = req.body.reason ? String(req.body.reason).trim().slice(0, 240) : 'User blocked via platform safety controls';
    if (!blockedId || blockedId === Number(req.user.id)) {
      setFlash(req, 'warning', 'Invalid user selection.');
      return res.redirect('/chat');
    }

    await db.execute(
      `INSERT IGNORE INTO user_blocks (blocker_id, blocked_id, reason) VALUES (?, ?, ?)`,
      [req.user.id, blockedId, reason]
    );
    await auditService.logAudit({ actorId: req.user.id, action: 'user.block', entityType: 'user', entityId: blockedId, req });
    setFlash(req, 'info', 'User has been blocked. They can no longer message you.');
    return res.redirect(sanitizeRedirectUrl(req.body.return_to, '/profile'));
  } catch (err) {
    return next(err);
  }
}

async function postUnblockUser(req, res, next) {
  try {
    const blockedId = Number(req.body.blocked_user_id);
    await db.execute('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?', [req.user.id, blockedId]);
    setFlash(req, 'info', 'User unblocked.');
    return res.redirect('/profile');
  } catch (err) {
    return next(err);
  }
}

async function postReportContent(req, res, next) {
  try {
    const { target_type, target_id, reported_user_id, reason, details, return_to } = req.body;
    const allowedTypes = ['user', 'lost_report', 'found_report', 'message', 'claim'];
    const safeReturnTo = sanitizeRedirectUrl(return_to, '/dashboard');
    if (!allowedTypes.includes(target_type) || !target_id || !reason) {
      setFlash(req, 'danger', 'Please select a reason when submitting a safety report.');
      return res.redirect(safeReturnTo);
    }

    const resRep = await db.execute(
      `INSERT INTO user_reports (reporter_id, reported_user_id, target_type, target_id, reason, details, status)
       VALUES (?, ?, ?, ?, ?, ?, 'open')`,
      [
        req.user.id,
        reported_user_id ? Number(reported_user_id) : null,
        target_type,
        Number(target_id),
        String(reason).trim().slice(0, 110),
        details ? String(details).trim().slice(0, 1000) : null
      ]
    );

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'safety_report.create',
      entityType: target_type,
      entityId: Number(target_id),
      req,
      details: { reportId: resRep.insertId, reason }
    });

    setFlash(req, 'success', 'Thank you. Your safety report has been queued for human moderator review.');
    return res.redirect(safeReturnTo);
  } catch (err) {
    return next(err);
  }
}

/**
 * SAFE HANDOVER CREATION (requires approved/accepted claim — strictly rejects pending/rejected/cancelled!)
 * Supports BOTH Found-Report claims and Direct Lost-Report claims with duplicate & race-condition protection.
 */
async function postCreateHandover(req, res, next) {
  try {
    const claimId = Number(req.params.claimId);
    const { meeting_location, meeting_time, notes } = req.body;

    const claim = await db.queryOne(
      `SELECT cl.*,
              fr.user_id AS finder_id, fr.case_id AS found_case_id,
              lr.user_id AS lost_owner_id, lr.case_id AS lost_case_id
       FROM claims cl
       LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
       LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
       WHERE cl.id = ?`,
      [claimId]
    );
    if (!claim) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Claim not found.' });
    }

    const parties = claimWorkflow.resolveClaimParties(claim);
    const uid = Number(req.user.id);
    const isOwner = uid === parties.handoverOwnerId;
    const isFinder = uid === parties.handoverFinderId;
    const isAdmin = isAdminRole(req.user);
    if (!isOwner && !isFinder && !isAdmin) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Unauthorized.' });
    }

    if (!claimWorkflow.HANDOVER_ELIGIBLE_STATUSES.has(claim.claim_status)) {
      if (['rejected', 'cancelled', 'completed'].includes(claim.claim_status)) {
        return res.status(400).render('pages/error', {
          title: 'Handover Not Allowed',
          statusCode: 400,
          message: `Claims in "${claim.claim_status.toUpperCase()}" status cannot proceed to handover.`
        });
      }
      setFlash(req, 'warning', 'This claim must be accepted/approved before scheduling a safe handover.');
      return res.redirect(`/claims/${claimId}`);
    }

    if (!meeting_location || !meeting_time) {
      setFlash(req, 'danger', 'Please provide a safe public meeting location and meeting date/time.');
      return res.redirect(`/claims/${claimId}`);
    }

    const handoverRef = caseIdService.generateReferenceCode('HND');
    const normalizedTime = String(meeting_time).replace('T', ' ').slice(0, 19);

    let handoverResult;
    try {
      handoverResult = await db.transaction(async (tx) => {
        const existingHandover = await tx.queryOne(
          `SELECT id, handover_ref, status FROM handover_records
           WHERE claim_id = ? AND status IN ('requested','scheduled','partially_confirmed','completed')
           LIMIT 1`,
          [claimId]
        );
        if (existingHandover) {
          return { duplicate: true, existing: existingHandover };
        }

        const resHnd = await tx.execute(
          `INSERT INTO handover_records (
             handover_ref, claim_id, active_claim_lock, found_report_id, lost_report_id, owner_id, finder_id,
             meeting_location_encrypted, meeting_time, notes_encrypted, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled')`,
          [
            handoverRef,
            claimId,
            claimId,
            claim.found_report_id || null,
            claim.lost_report_id || null,
            parties.handoverOwnerId,
            parties.handoverFinderId,
            privacyService.encryptText(String(meeting_location).trim()),
            normalizedTime,
            privacyService.encryptText(notes ? String(notes).trim() : null)
          ]
        );
        return { duplicate: false, id: resHnd.insertId };
      });
    } catch (txErr) {
      const msg = String(txErr && (txErr.code || txErr.errstr || txErr.message) || '');
      if (/ER_DUP_ENTRY|SQLITE_CONSTRAINT|UNIQUE constraint failed/i.test(msg)) {
        setFlash(req, 'info', 'A safe handover is already scheduled or completed for this claim.');
        return res.redirect(`/claims/${claimId}`);
      }
      throw txErr;
    }

    if (handoverResult.duplicate) {
      setFlash(req, 'info', `Handover ${handoverResult.existing.handover_ref} is already ${handoverResult.existing.status.replace('_', ' ')} for this claim.`);
      return res.redirect(`/claims/${claimId}`);
    }

    const otherPartyId = isOwner ? parties.handoverFinderId : parties.handoverOwnerId;
    await notificationService.createNotification({
      userId: otherPartyId,
      type: 'handover_requested',
      title: `Safe Handover Scheduled (${handoverRef})`,
      message: `A safe handover (${handoverRef}) has been scheduled for ${parties.targetCaseId}. Meet in a public place and confirm only after physical handover.`,
      linkUrl: `/claims/${claimId}`
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'handover.create',
      entityType: 'handover',
      entityId: handoverResult.id,
      req,
      details: { handoverRef, claimId }
    });

    setFlash(req, 'success', `Handover ${handoverRef} scheduled privately! Exact meeting location is encrypted and hidden from the public.`);
    return res.redirect(`/claims/${claimId}`);
  } catch (err) {
    return next(err);
  }
}

/**
 * DUAL-PARTY HANDOVER CONFIRMATION
 * Only the verified owner and finder can confirm their own side.
 * Once BOTH confirm:
 * - handover_records.status -> 'completed'
 * - claims.claim_status -> 'completed' (+ status history entry)
 * - lost_reports / found_reports -> 'recovered'
 * - recovery_records created & recovery_count incremented
 */
async function postConfirmHandover(req, res, next) {
  try {
    const handoverId = Number(req.params.handoverId);
    const { recovery_story, share_public_story } = req.body;

    const handover = await db.queryOne(
      `SELECT hr.*,
              cl.claim_status, cl.claim_type,
              COALESCE(fr.district_id, lr.district_id) AS district_id,
              COALESCE(fr.case_id, lr.case_id) AS case_id,
              COALESCE(fi.category_id, li.category_id) AS category_id
       FROM handover_records hr
       JOIN claims cl ON hr.claim_id = cl.id
       LEFT JOIN found_reports fr ON hr.found_report_id = fr.id
       LEFT JOIN items fi ON fr.item_id = fi.id
       LEFT JOIN lost_reports lr ON hr.lost_report_id = lr.id
       LEFT JOIN items li ON lr.item_id = li.id
       WHERE hr.id = ?`,
      [handoverId]
    );
    if (!handover) {
      return res.status(404).render('pages/error', { title: 'Not Found', statusCode: 404, message: 'Handover record not found.' });
    }

    const isOwner = Number(req.user.id) === Number(handover.owner_id);
    const isFinder = Number(req.user.id) === Number(handover.finder_id);
    if (!isOwner && !isFinder) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Only the verified owner or finder can confirm handover.' });
    }

    if (handover.status === 'completed') {
      setFlash(req, 'info', 'This handover has already been completed.');
      return res.redirect(`/claims/${handover.claim_id}`);
    }

    const result = await db.transaction(async (tx) => {
      if (isOwner && !handover.owner_confirmed_at) {
        await tx.execute('UPDATE handover_records SET owner_confirmed_at = NOW() WHERE id = ?', [handoverId]);
      }
      if (isFinder && !handover.finder_confirmed_at) {
        await tx.execute('UPDATE handover_records SET finder_confirmed_at = NOW() WHERE id = ?', [handoverId]);
      }

      const updated = await tx.queryOne('SELECT * FROM handover_records WHERE id = ?', [handoverId]);
      const bothConfirmed = Boolean(updated.owner_confirmed_at && updated.finder_confirmed_at);

      if (bothConfirmed) {
        await tx.execute("UPDATE handover_records SET status = 'completed' WHERE id = ?", [handoverId]);
        if (handover.found_report_id) {
          await tx.execute("UPDATE found_reports SET report_status = 'recovered' WHERE id = ?", [handover.found_report_id]);
        }
        if (handover.lost_report_id) {
          await tx.execute("UPDATE lost_reports SET report_status = 'recovered' WHERE id = ?", [handover.lost_report_id]);
        }

        // Transition claim status to COMPLETED only after authorized dual-party handover confirmation
        await tx.execute("UPDATE claims SET claim_status = 'completed', updated_at = NOW() WHERE id = ?", [handover.claim_id]);
        await claimWorkflow.recordStatusHistory(tx, {
          claimId: handover.claim_id,
          fromStatus: handover.claim_status,
          toStatus: 'completed',
          changedBy: req.user.id,
          note: `Handover ${handover.handover_ref} confirmed by both parties. Item marked RECOVERED.`
        });

        const recoveryCode = caseIdService.generateReferenceCode('REC');
        await tx.execute(
          `INSERT INTO recovery_records (
             recovery_code, handover_id, claim_id, lost_report_id, found_report_id,
             owner_id, finder_id, category_id, district_id, recovery_story, share_public_story, is_demo
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            recoveryCode,
            handoverId,
            handover.claim_id,
            handover.lost_report_id || null,
            handover.found_report_id || null,
            handover.owner_id,
            handover.finder_id,
            handover.category_id,
            handover.district_id,
            recovery_story ? String(recovery_story).trim().slice(0, 600) : null,
            share_public_story === '1' || share_public_story === 'on' ? 1 : 0
          ]
        );

        await tx.execute(
          `UPDATE user_profiles
           SET recovery_count = recovery_count + 1,
               trust_score = CASE WHEN trust_score + 10 > 100 THEN 100 ELSE trust_score + 10 END
           WHERE user_id IN (?, ?)`,
          [handover.owner_id, handover.finder_id]
        );

        return { completed: true, recoveryCode };
      }

      await tx.execute("UPDATE handover_records SET status = 'partially_confirmed' WHERE id = ?", [handoverId]);
      return { completed: false, recoveryCode: null };
    });

    const otherPartyId = isOwner ? handover.finder_id : handover.owner_id;
    if (result.completed) {
      // Award transparent, deduplicated contribution points & badges on real completed recovery/handover only
      contributionService.awardContributionEvent({
        userId: handover.finder_id,
        eventKey: `handover_completed:${handoverId}:${handover.finder_id}`,
        eventType: 'handover_completed',
        entityType: 'handover',
        entityId: handoverId,
        description: `Completed verified dual-party handover (${handover.handover_ref})`
      }).catch(() => {});
      contributionService.awardContributionEvent({
        userId: handover.finder_id,
        eventKey: `recovery_completed:${result.recoveryCode}:${handover.finder_id}`,
        eventType: 'recovery_completed',
        entityType: 'recovery',
        entityId: handoverId,
        description: `Helped return item (${result.recoveryCode})`
      }).catch(() => {});
      contributionService.awardContributionEvent({
        userId: handover.owner_id,
        eventKey: `recovery_completed:${result.recoveryCode}:${handover.owner_id}`,
        eventType: 'recovery_completed',
        entityType: 'recovery',
        entityId: handoverId,
        description: `Confirmed safe item recovery (${result.recoveryCode})`
      }).catch(() => {});

      if (handover.lost_report_id) {
        reportLifecycle.recordReportEvent({
          reportType: 'lost',
          reportId: handover.lost_report_id,
          eventType: 'recovery_completed',
          title: `Recovery completed (${result.recoveryCode})`,
          description: `Dual-party handover ${handover.handover_ref} confirmed.`,
          actorId: req.user.id,
          visibility: 'public'
        }).catch(() => {});
      }
      if (handover.found_report_id) {
        reportLifecycle.recordReportEvent({
          reportType: 'found',
          reportId: handover.found_report_id,
          eventType: 'recovery_completed',
          title: `Recovery completed (${result.recoveryCode})`,
          description: `Dual-party handover ${handover.handover_ref} confirmed.`,
          actorId: req.user.id,
          visibility: 'public'
        }).catch(() => {});
      }

      await notificationService.createNotification({
        userId: handover.owner_id,
        type: 'handover_confirmed',
        title: `Item Recovered! (${result.recoveryCode})`,
        message: `Both parties confirmed handover ${handover.handover_ref}. Case ${handover.case_id} is now officially marked Recovered!`,
        linkUrl: `/claims/${handover.claim_id}`
      });
      await notificationService.createNotification({
        userId: handover.finder_id,
        type: 'case_closed',
        title: `Recovery Completed (${result.recoveryCode})`,
        message: `Thank you for returning the item! Handover ${handover.handover_ref} is complete and recorded in your recovery history.`,
        linkUrl: `/claims/${handover.claim_id}`
      });
      setFlash(req, 'success', `Handover confirmed by both parties! Claim completed and Recovery record ${result.recoveryCode} created.`);
    } else {
      await notificationService.createNotification({
        userId: otherPartyId,
        type: 'handover_confirmed',
        title: `Handover Confirmation Pending (${handover.handover_ref})`,
        message: `The other party confirmed handover ${handover.handover_ref}. Please confirm once you have completed the handover.`,
        linkUrl: `/claims/${handover.claim_id}`
      });
      setFlash(req, 'info', 'Your handover confirmation has been recorded. Waiting for the other party to confirm.');
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: result.completed ? 'handover.completed' : 'handover.party_confirmed',
      entityType: 'handover',
      entityId: handoverId,
      req,
      details: result
    });

    return res.redirect(`/claims/${handover.claim_id}`);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  bindSocketIo,
  canAccessConversation,
  sendMessageInternal,
  listConversations,
  startConversationForClaim,
  getConversationDetail,
  postSendMessage,
  postBlockUser,
  postUnblockUser,
  postReportContent,
  postCreateHandover,
  postConfirmHandover
};
