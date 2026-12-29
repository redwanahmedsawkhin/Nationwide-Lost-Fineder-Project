'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/database');
const env = require('../config/environment');
const { setFlash, isSuperAdmin, isAdminRole } = require('../middleware/auth');
const auditService = require('../services/auditService');
const mailService = require('../services/mailService');
const sessionControlService = require('../services/sessionControlService');
const authController = require('./authController');

const VALID_ROLES = ['super_admin', 'admin', 'moderator', 'user', 'verified_org'];
const ADMIN_TIER_ROLES = ['super_admin', 'admin'];

function parsePositiveId(raw) {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function csvCell(val) {
  if (val === null || val === undefined) return '""';
  let str = String(val);
  // Neutralize spreadsheet formula injection (CWE-1236)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

async function countActiveSuperAdmins(tx = db) {
  const row = await tx.queryOne(
    `SELECT COUNT(*) AS cnt
     FROM users u JOIN roles r ON u.role_id = r.id
     WHERE r.name = 'super_admin' AND u.account_status = 'active' AND u.deleted_at IS NULL`
  );
  return Number(row ? row.cnt : 0);
}

async function countActiveAdmins(tx = db) {
  const row = await tx.queryOne(
    `SELECT COUNT(*) AS cnt
     FROM users u JOIN roles r ON u.role_id = r.id
     WHERE r.name IN ('super_admin', 'admin') AND u.account_status = 'active' AND u.deleted_at IS NULL`
  );
  return Number(row ? row.cnt : 0);
}

async function fetchUserWithRole(userId, tx = db) {
  return tx.queryOne(
    `SELECT u.*, r.name AS role_name, r.display_name AS role_display_name,
            up.bio, NULL AS avatar_url, up.preferred_language, up.division_id, up.district_id, up.upazila_id,
            up.recovery_count, up.trust_score,
            dv.name AS division_name, ds.name AS district_name, upz.name AS upazila_name,
            sb.full_name AS suspended_by_name, db_actor.full_name AS deleted_by_name
     FROM users u
     JOIN roles r ON u.role_id = r.id
     LEFT JOIN user_profiles up ON up.user_id = u.id
     LEFT JOIN divisions dv ON up.division_id = dv.id
     LEFT JOIN districts ds ON up.district_id = ds.id
     LEFT JOIN upazilas upz ON up.upazila_id = upz.id
     LEFT JOIN users sb ON u.suspended_by = sb.id
     LEFT JOIN users db_actor ON u.deleted_by = db_actor.id
     WHERE u.id = ?`,
    [userId]
  );
}

async function getUserDependencySummary(userId, tx = db) {
  const checks = await Promise.all([
    tx.queryOne('SELECT COUNT(*) AS c FROM lost_reports WHERE user_id = ?', [userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM found_reports WHERE user_id = ?', [userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM claims WHERE claimant_id = ?', [userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM conversations WHERE participant_one_id = ? OR participant_two_id = ?', [userId, userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM messages WHERE sender_id = ?', [userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM handover_records WHERE owner_id = ? OR finder_id = ?', [userId, userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM recovery_records WHERE owner_id = ? OR finder_id = ?', [userId, userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM item_images WHERE uploaded_by = ?', [userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM ownership_evidence WHERE uploaded_by = ?', [userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM user_reports WHERE reporter_id = ?', [userId]),
    tx.queryOne('SELECT COUNT(*) AS c FROM verification_questions WHERE created_by = ?', [userId])
  ]);

  const counts = {
    lostReports: Number(checks[0]?.c || 0),
    foundReports: Number(checks[1]?.c || 0),
    claims: Number(checks[2]?.c || 0),
    conversations: Number(checks[3]?.c || 0),
    messages: Number(checks[4]?.c || 0),
    handovers: Number(checks[5]?.c || 0),
    recoveries: Number(checks[6]?.c || 0),
    itemImages: Number(checks[7]?.c || 0),
    ownershipEvidence: Number(checks[8]?.c || 0),
    filedSafetyReports: Number(checks[9]?.c || 0),
    verificationQuestions: Number(checks[10]?.c || 0)
  };
  counts.totalOperational =
    counts.lostReports +
    counts.foundReports +
    counts.claims +
    counts.conversations +
    counts.messages +
    counts.handovers +
    counts.recoveries +
    counts.itemImages +
    counts.ownershipEvidence +
    counts.filedSafetyReports +
    counts.verificationQuestions;

  return counts;
}

/**
 * Evaluates server-side RBAC + system-integrity rules for acting on a target user.
 */
async function evaluateTargetGuard(actor, target, action) {
  if (!target) {
    return { allowed: false, statusCode: 404, message: 'Target user not found.' };
  }

  const isSelf = Number(actor.id) === Number(target.id);
  const actorIsSuper = isSuperAdmin(actor);
  const actorIsAdmin = isAdminRole(actor);
  const targetIsSuper = target.role_name === 'super_admin';
  const targetIsAdminTier = ADMIN_TIER_ROLES.includes(target.role_name);
  const targetIsModerator = target.role_name === 'moderator';
  const targetIsOriginalAdmin = Number(target.id) === 1;

  // Destructive & high-privilege actions require Admin or Super Admin (never Moderator)
  const adminOnlyActions = ['deactivate', 'delete_permanent', 'role_change', 'reset_verification'];
  if (adminOnlyActions.includes(action) && !actorIsAdmin) {
    return { allowed: false, statusCode: 403, message: 'Moderators are not authorized to perform this administrative action.' };
  }

  // Only Super Admin can manage Admin or Super Admin accounts
  if (targetIsAdminTier && !actorIsSuper && action !== 'view') {
    return { allowed: false, statusCode: 403, message: 'Only a Super Admin can modify administrator accounts.' };
  }

  // Moderators cannot moderate other moderators
  if (targetIsModerator && !actorIsAdmin && action !== 'view') {
    return { allowed: false, statusCode: 403, message: 'Only an Administrator can manage Moderator accounts.' };
  }

  if (isSelf && ['suspend', 'deactivate', 'delete_permanent', 'reset_verification', 'role_change'].includes(action)) {
    return { allowed: false, statusCode: 400, message: 'You cannot perform this destructive or privilege-removing action on your own account.' };
  }

  if (targetIsOriginalAdmin && ['suspend', 'deactivate', 'delete_permanent', 'role_change', 'reset_verification'].includes(action)) {
    return { allowed: false, statusCode: 403, message: 'The primary system administrator account is protected and cannot be suspended, demoted, or deleted.' };
  }

  if (targetIsSuper && ['suspend', 'deactivate', 'delete_permanent', 'role_change', 'reset_verification'].includes(action)) {
    const activeSuperCount = await countActiveSuperAdmins();
    if (activeSuperCount <= 1) {
      return { allowed: false, statusCode: 403, message: 'Cannot suspend, demote, or delete the last active Super Admin.' };
    }
  }

  if (targetIsAdminTier && ['suspend', 'deactivate', 'delete_permanent'].includes(action)) {
    const activeAdminCount = await countActiveAdmins();
    if (activeAdminCount <= 1) {
      return { allowed: false, statusCode: 403, message: 'Cannot suspend or delete the last active administrator.' };
    }
  }

  return { allowed: true };
}

function buildUserFilterQuery(queryParams = {}) {
  const q = String(queryParams.q || '').trim();
  const verified = String(queryParams.verified || 'all').trim().toLowerCase();
  const status = String(queryParams.status || 'all').trim().toLowerCase();
  const role = String(queryParams.role || 'all').trim().toLowerCase();
  const sort = String(queryParams.sort || 'created_desc').trim().toLowerCase();

  const where = [];
  const params = [];

  if (status === 'deleted') {
    where.push('u.deleted_at IS NOT NULL');
  } else {
    where.push('u.deleted_at IS NULL');
    if (['active', 'suspended', 'deactivated'].includes(status)) {
      where.push('u.account_status = ?');
      params.push(status);
    }
  }

  if (verified === 'verified') {
    where.push('u.is_email_verified = 1');
  } else if (verified === 'unverified') {
    where.push('u.is_email_verified = 0');
  }

  if (VALID_ROLES.includes(role)) {
    where.push('r.name = ?');
    params.push(role);
  }

  if (q) {
    const numericId = /^\d+$/.test(q) ? Number(q) : null;
    const like = `%${q.toLowerCase()}%`;
    if (numericId) {
      where.push('(u.id = ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(COALESCE(u.phone, \'\')) LIKE ?)');
      params.push(numericId, like, like, like);
    } else {
      where.push('(LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(COALESCE(u.phone, \'\')) LIKE ?)');
      params.push(like, like, like);
    }
  }

  // Strictly whitelisted ORDER BY clauses
  const orderMap = {
    created_desc: 'u.created_at DESC, u.id DESC',
    created_asc: 'u.created_at ASC, u.id ASC',
    login_desc: 'CASE WHEN u.last_login_at IS NULL THEN 1 ELSE 0 END ASC, u.last_login_at DESC, u.id DESC',
    login_asc: 'CASE WHEN u.last_login_at IS NULL THEN 0 ELSE 1 END ASC, u.last_login_at ASC, u.id ASC',
    name_asc: 'u.full_name ASC, u.id ASC'
  };
  const orderBy = orderMap[sort] || orderMap.created_desc;

  return {
    whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '',
    params,
    orderBy,
    filters: { q, verified, status, role, sort }
  };
}

async function listUsers(req, res, next) {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
    const limit = Math.min(50, Math.max(5, parseInt(req.query.limit || '15', 10) || 15));
    const offset = (page - 1) * limit;

    const { whereSql, params, orderBy, filters } = buildUserFilterQuery(req.query);

    const sevenDaysAgoUtc = authController.toUtcDateTime(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [
      totalRow,
      verifiedRow,
      unverifiedRow,
      activeRow,
      suspendedRow,
      adminsRow,
      recentRow,
      filteredCountRow,
      activeSuperCount
    ] = await Promise.all([
      db.queryOne('SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL'),
      db.queryOne('SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL AND is_email_verified = 1'),
      db.queryOne('SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL AND is_email_verified = 0'),
      db.queryOne("SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL AND account_status = 'active'"),
      db.queryOne("SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL AND account_status = 'suspended'"),
      db.queryOne("SELECT COUNT(*) AS c FROM users u JOIN roles r ON u.role_id = r.id WHERE u.deleted_at IS NULL AND r.name IN ('super_admin','admin','moderator')"),
      db.queryOne('SELECT COUNT(*) AS c FROM users WHERE deleted_at IS NULL AND created_at >= ?', [sevenDaysAgoUtc]),
      db.queryOne(`SELECT COUNT(*) AS c FROM users u JOIN roles r ON u.role_id = r.id ${whereSql}`, params),
      countActiveSuperAdmins()
    ]);

    const totalFiltered = Number(filteredCountRow?.c || 0);
    const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
    const safePage = Math.min(page, totalPages);
    const safeOffset = (safePage - 1) * limit;

    const [users] = await db.query(
      `SELECT u.id, u.full_name, u.email, u.phone, r.name AS role_name, r.display_name AS role_display_name,
              u.user_verification_status, u.is_email_verified, u.email_verified_at,
              u.email_verification_sent_at, u.verification_attempts,
              u.is_phone_verified, u.is_identity_verified,
              u.account_status, u.suspended_at, u.suspension_reason, u.suspension_expires_at,
              u.is_demo, u.is_anonymized, u.last_login_at, u.deleted_at, u.created_at,
              NULL AS avatar_url, up.recovery_count
       FROM users u
       JOIN roles r ON u.role_id = r.id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       ${whereSql}
       ORDER BY ${orderBy}
       LIMIT ${limit} OFFSET ${safeOffset}`,
      params
    );

    const [roles] = await db.query(
      "SELECT id, name, display_name FROM roles WHERE name IN ('super_admin','admin','moderator','user','verified_org') ORDER BY id ASC"
    );

    const enrichedUsers = users.map((u) => {
      const isSelf = Number(u.id) === Number(req.user.id);
      const isOriginalAdmin = Number(u.id) === 1;
      const isLastSuper = u.role_name === 'super_admin' && activeSuperCount <= 1;
      const targetIsAdminTier = ADMIN_TIER_ROLES.includes(u.role_name);
      const canDelete =
        isAdminRole(req.user) &&
        !isSelf &&
        !isOriginalAdmin &&
        !isLastSuper &&
        (!targetIsAdminTier || isSuperAdmin(req.user));
      const canSuspend =
        !isSelf &&
        !isOriginalAdmin &&
        !isLastSuper &&
        (!targetIsAdminTier || isSuperAdmin(req.user)) &&
        (u.role_name !== 'moderator' || isAdminRole(req.user));

      return {
        ...u,
        isSelf,
        isProtected: isSelf || isOriginalAdmin || isLastSuper,
        canDelete,
        canSuspend
      };
    });

    const stats = {
      totalUsers: Number(totalRow?.c || 0),
      verifiedUsers: Number(verifiedRow?.c || 0),
      unverifiedUsers: Number(unverifiedRow?.c || 0),
      activeUsers: Number(activeRow?.c || 0),
      suspendedUsers: Number(suspendedRow?.c || 0),
      administrators: Number(adminsRow?.c || 0),
      recentUsers: Number(recentRow?.c || 0)
    };

    const smtpDiag = mailService.getSmtpDiagnostics({ reloadEnv: true });

    // Build base query string for pagination & CSV export
    const qs = new URLSearchParams();
    if (filters.q) qs.set('q', filters.q);
    if (filters.verified !== 'all') qs.set('verified', filters.verified);
    if (filters.status !== 'all') qs.set('status', filters.status);
    if (filters.role !== 'all') qs.set('role', filters.role);
    if (filters.sort !== 'created_desc') qs.set('sort', filters.sort);

    return res.render('admin/users', {
      title: 'User Management — Admin',
      activeTab: 'users',
      stats,
      users: enrichedUsers,
      roles,
      filters,
      filterQueryString: qs.toString(),
      pagination: {
        page: safePage,
        limit,
        total: totalFiltered,
        totalPages
      },
      smtpDiag,
      canUseAdminActions: isAdminRole(req.user),
      canManageAdminRoles: isSuperAdmin(req.user)
    });
  } catch (err) {
    return next(err);
  }
}

async function exportUsersCsv(req, res, next) {
  try {
    const { whereSql, params, orderBy, filters } = buildUserFilterQuery(req.query);
    const [rows] = await db.query(
      `SELECT u.id, u.full_name, u.email, u.phone, r.display_name AS role_display_name,
              u.is_email_verified, u.email_verified_at, u.account_status,
              u.suspension_reason, u.created_at, u.last_login_at, u.deleted_at
       FROM users u
       JOIN roles r ON u.role_id = r.id
       ${whereSql}
       ORDER BY ${orderBy}
       LIMIT 5000`,
      params
    );

    const headers = [
      'User ID', 'Full Name', 'Email Address', 'Phone Number', 'Role',
      'Email Verified', 'Email Verified At', 'Account Status',
      'Suspension Reason', 'Registration Date', 'Last Login', 'Deleted At'
    ];
    const lines = [headers.map(csvCell).join(',')];
    for (const r of rows) {
      lines.push([
        r.id,
        r.full_name,
        r.email,
        r.phone || '',
        r.role_display_name,
        Number(r.is_email_verified) === 1 ? 'Verified' : 'Unverified',
        r.email_verified_at || '',
        r.account_status,
        r.suspension_reason || '',
        r.created_at || '',
        r.last_login_at || '',
        r.deleted_at || ''
      ].map(csvCell).join(','));
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.users.export_csv',
      entityType: 'user',
      req,
      details: { exportedCount: rows.length, filters }
    });

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lostfinder-users-${stamp}.csv"`);
    return res.send(lines.join('\r\n'));
  } catch (err) {
    return next(err);
  }
}

async function getUserDetails(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) {
      return res.status(404).render('pages/error', { title: 'User Not Found', statusCode: 404, message: 'Invalid user ID.' });
    }

    const target = await fetchUserWithRole(targetId);
    if (!target) {
      return res.status(404).render('pages/error', { title: 'User Not Found', statusCode: 404, message: 'The requested user account could not be found.' });
    }

    const [
      deps,
      [lostReports],
      [foundReports],
      [claims],
      [recoveries],
      [notifications],
      [auditLogs],
      [roles],
      [divisions],
      activeSuperCount
    ] = await Promise.all([
      getUserDependencySummary(targetId),
      db.query(
        `SELECT lr.id, lr.case_id, lr.report_status, lr.lost_date, lr.created_at, i.item_name, ds.name AS district_name
         FROM lost_reports lr JOIN items i ON lr.item_id = i.id JOIN districts ds ON lr.district_id = ds.id
         WHERE lr.user_id = ? AND lr.deleted_at IS NULL ORDER BY lr.created_at DESC LIMIT 15`,
        [targetId]
      ),
      db.query(
        `SELECT fr.id, fr.case_id, fr.report_status, fr.found_date, fr.created_at, i.item_name, ds.name AS district_name
         FROM found_reports fr JOIN items i ON fr.item_id = i.id JOIN districts ds ON fr.district_id = ds.id
         WHERE fr.user_id = ? AND fr.deleted_at IS NULL ORDER BY fr.created_at DESC LIMIT 15`,
        [targetId]
      ),
      db.query(
        `SELECT cl.id, cl.claim_code, cl.claim_status, cl.is_disputed, cl.created_at, fr.case_id AS found_case_id, i.item_name
         FROM claims cl JOIN found_reports fr ON cl.found_report_id = fr.id JOIN items i ON fr.item_id = i.id
         WHERE cl.claimant_id = ? ORDER BY cl.created_at DESC LIMIT 15`,
        [targetId]
      ),
      db.query(
        `SELECT rr.id, rr.recovery_code, rr.recovered_at, c.name AS category_name, ds.name AS district_name
         FROM recovery_records rr JOIN categories c ON rr.category_id = c.id JOIN districts ds ON rr.district_id = ds.id
         WHERE rr.owner_id = ? OR rr.finder_id = ? ORDER BY rr.recovered_at DESC LIMIT 10`,
        [targetId, targetId]
      ),
      db.query(
        `SELECT id, type, title, is_read, created_at
         FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 12`,
        [targetId]
      ),
      db.query(
        `SELECT al.*, a.full_name AS actor_name
         FROM audit_logs al LEFT JOIN users a ON al.actor_id = a.id
         WHERE (al.entity_type = 'user' AND al.entity_id = ?) OR al.actor_id = ?
         ORDER BY al.created_at DESC LIMIT 30`,
        [targetId, targetId]
      ),
      db.query("SELECT id, name, display_name FROM roles WHERE name IN ('super_admin','admin','moderator','user','verified_org') ORDER BY id ASC"),
      db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC'),
      countActiveSuperAdmins()
    ]);

    const isSelf = Number(target.id) === Number(req.user.id);
    const isOriginalAdmin = Number(target.id) === 1;
    const isLastSuper = target.role_name === 'super_admin' && activeSuperCount <= 1;
    const targetIsAdminTier = ADMIN_TIER_ROLES.includes(target.role_name);

    const permissions = {
      canEdit: (!targetIsAdminTier || isSuperAdmin(req.user)) && (target.role_name !== 'moderator' || isAdminRole(req.user)) && !Number(target.is_anonymized),
      canChangeRole: isAdminRole(req.user) && !isSelf && !isOriginalAdmin && !isLastSuper && (!targetIsAdminTier || isSuperAdmin(req.user)) && !Number(target.is_anonymized),
      canSuspend: !isSelf && !isOriginalAdmin && !isLastSuper && (!targetIsAdminTier || isSuperAdmin(req.user)) && (target.role_name !== 'moderator' || isAdminRole(req.user)) && !Number(target.is_anonymized),
      canDeactivate: isAdminRole(req.user) && !isSelf && !isOriginalAdmin && !isLastSuper && (!targetIsAdminTier || isSuperAdmin(req.user)) && !target.deleted_at,
      canPermanentDelete: isAdminRole(req.user) && !isSelf && !isOriginalAdmin && !isLastSuper && (!targetIsAdminTier || isSuperAdmin(req.user)) && !Number(target.is_anonymized),
      canResetVerification: isAdminRole(req.user) && !isSelf && !isOriginalAdmin && !isLastSuper && (!targetIsAdminTier || isSuperAdmin(req.user)) && Number(target.is_email_verified) === 1,
      canResendVerification: !Number(target.is_email_verified) && !target.deleted_at && !Number(target.is_anonymized),
      canAssignAdminRoles: isSuperAdmin(req.user)
    };

    return res.render('admin/user-detail', {
      title: `${target.full_name} (User #${target.id}) — Admin`,
      activeTab: 'users',
      target,
      deps,
      lostReports,
      foundReports,
      claims,
      recoveries,
      notifications,
      auditLogs,
      roles,
      divisions,
      permissions,
      smtpDiag: mailService.getSmtpDiagnostics()
    });
  } catch (err) {
    return next(err);
  }
}

async function editUser(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);

    const guard = await evaluateTargetGuard(req.user, target, 'edit');
    if (!guard.allowed) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.edit', entityType: 'user', entityId: targetId, req, status: 'failure', reason: guard.message });
      return res.status(guard.statusCode).render('pages/error', { title: 'Action Not Permitted', statusCode: guard.statusCode, message: guard.message });
    }

    if (Number(target.is_anonymized) === 1) {
      setFlash(req, 'danger', 'Anonymized deleted accounts cannot be edited.');
      return res.redirect(`/admin/users/${targetId}`);
    }

    const fullName = String(req.body.full_name || '').trim();
    const phone = req.body.phone ? String(req.body.phone).trim() : null;
    const preferredLanguage = req.body.preferred_language === 'bn' ? 'bn' : 'en';
    const bio = req.body.bio ? String(req.body.bio).trim().slice(0, 500) : null;
    const divisionId = req.body.division_id ? parsePositiveId(req.body.division_id) : null;
    const districtId = req.body.district_id ? parsePositiveId(req.body.district_id) : null;
    const upazilaId = req.body.upazila_id ? parsePositiveId(req.body.upazila_id) : null;
    const reason = String(req.body.reason || 'Administrative profile update').trim().slice(0, 500);

    if (fullName.length < 2 || fullName.length > 120) {
      setFlash(req, 'danger', 'Full name must be between 2 and 120 characters.');
      return res.redirect(`/admin/users/${targetId}`);
    }
    if (phone && !/^[+\d][\d\s-]{7,20}$/.test(phone)) {
      setFlash(req, 'danger', 'Please provide a valid phone number format.');
      return res.redirect(`/admin/users/${targetId}`);
    }

    await db.transaction(async (tx) => {
      await tx.execute('UPDATE users SET full_name = ?, phone = ? WHERE id = ?', [fullName, phone, targetId]);
      const prof = await tx.queryOne('SELECT user_id FROM user_profiles WHERE user_id = ?', [targetId]);
      if (prof) {
        await tx.execute(
          `UPDATE user_profiles
           SET preferred_language = ?, bio = ?, division_id = ?, district_id = ?, upazila_id = ?
           WHERE user_id = ?`,
          [preferredLanguage, bio, divisionId, districtId, upazilaId, targetId]
        );
      } else {
        await tx.execute(
          `INSERT INTO user_profiles (user_id, preferred_language, bio, division_id, district_id, upazila_id, trust_score)
           VALUES (?, ?, ?, ?, ?, ?, 50)`,
          [targetId, preferredLanguage, bio, divisionId, districtId, upazilaId]
        );
      }
    });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.edit',
      entityType: 'user',
      entityId: targetId,
      req,
      reason,
      details: {
        previous: { full_name: target.full_name, phone: target.phone },
        updated: { full_name: fullName, phone, preferred_language: preferredLanguage }
      }
    });

    setFlash(req, 'success', `Updated profile details for ${fullName}.`);
    return res.redirect(`/admin/users/${targetId}`);
  } catch (err) {
    return next(err);
  }
}

async function updateUserRole(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);

    const guard = await evaluateTargetGuard(req.user, target, 'role_change');
    if (!guard.allowed) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.role_change', entityType: 'user', entityId: targetId, req, status: 'failure', reason: guard.message });
      return res.status(guard.statusCode).render('pages/error', { title: 'Role Change Blocked', statusCode: guard.statusCode, message: guard.message });
    }

    const requestedRoleName = String(req.body.role_name || '').trim().toLowerCase();
    const reason = String(req.body.reason || '').trim().slice(0, 500);

    if (!VALID_ROLES.includes(requestedRoleName)) {
      setFlash(req, 'danger', 'Invalid role selected.');
      return res.redirect(`/admin/users/${targetId}`);
    }

    // Prevent privilege escalation: only Super Admin may assign or revoke admin / super_admin roles
    if (ADMIN_TIER_ROLES.includes(requestedRoleName) && !isSuperAdmin(req.user)) {
      await auditService.logAudit({
        actorId: req.user.id,
        action: 'admin.user.role_change',
        entityType: 'user',
        entityId: targetId,
        req,
        status: 'failure',
        reason: 'Privilege escalation prevented: non-Super Admin attempted to assign administrator role',
        details: { attempted_role: requestedRoleName }
      });
      return res.status(403).render('pages/error', {
        title: 'Privilege Escalation Blocked',
        statusCode: 403,
        message: 'Only a Super Admin can grant or modify Administrator / Super Admin roles.'
      });
    }

    const roleRow = await db.queryOne('SELECT id, name, display_name FROM roles WHERE name = ?', [requestedRoleName]);
    if (!roleRow) {
      setFlash(req, 'danger', 'Role not found in database.');
      return res.redirect(`/admin/users/${targetId}`);
    }

    await db.execute('UPDATE users SET role_id = ? WHERE id = ?', [roleRow.id, targetId]);
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.role_change',
      entityType: 'user',
      entityId: targetId,
      req,
      reason: reason || `Role updated from ${target.role_name} to ${roleRow.name}`,
      details: { previous_role: target.role_name, new_role: roleRow.name }
    });

    setFlash(req, 'success', `Role for ${target.full_name} updated to ${roleRow.display_name}.`);
    return res.redirect(`/admin/users/${targetId}`);
  } catch (err) {
    return next(err);
  }
}

async function suspendUser(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);

    const guard = await evaluateTargetGuard(req.user, target, 'suspend');
    if (!guard.allowed) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.suspend', entityType: 'user', entityId: targetId, req, status: 'failure', reason: guard.message });
      return res.status(guard.statusCode).render('pages/error', { title: 'Suspension Blocked', statusCode: guard.statusCode, message: guard.message });
    }

    const reason = String(req.body.reason || '').trim().slice(0, 500);
    if (reason.length < 3) {
      setFlash(req, 'danger', 'Please provide a suspension reason (at least 3 characters).');
      return res.redirect(req.body.return_to === 'list' ? '/admin/users' : `/admin/users/${targetId}`);
    }

    let expiresUtc = null;
    if (req.body.suspension_expires_at && String(req.body.suspension_expires_at).trim()) {
      const expDate = new Date(req.body.suspension_expires_at);
      if (Number.isNaN(expDate.getTime()) || expDate.getTime() <= Date.now()) {
        setFlash(req, 'danger', 'Optional suspension expiry must be a valid future date and time.');
        return res.redirect(req.body.return_to === 'list' ? '/admin/users' : `/admin/users/${targetId}`);
      }
      expiresUtc = authController.toUtcDateTime(expDate.getTime());
    }

    const nowUtc = authController.toUtcDateTime(Date.now());
    await db.execute(
      `UPDATE users
       SET account_status = 'suspended', suspended_at = ?, suspended_by = ?,
           suspension_reason = ?, suspension_expires_at = ?
       WHERE id = ?`,
      [nowUtc, req.user.id, reason, expiresUtc, targetId]
    );

    const revoked = await sessionControlService.invalidateUserSessions(targetId);

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.suspend',
      entityType: 'user',
      entityId: targetId,
      req,
      reason,
      details: {
        suspension_expires_at: expiresUtc,
        sessionsRevoked: revoked.sessionsRevoked,
        socketsDisconnected: revoked.socketsDisconnected
      }
    });

    setFlash(req, 'warning', `User ${target.full_name} (#${targetId}) has been suspended and ${revoked.sessionsRevoked} active session(s) were revoked.`);
    return res.redirect(req.body.return_to === 'list' ? '/admin/users' : `/admin/users/${targetId}`);
  } catch (err) {
    return next(err);
  }
}

async function reactivateUser(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);

    const guard = await evaluateTargetGuard(req.user, target, 'reactivate');
    if (!guard.allowed) {
      return res.status(guard.statusCode).render('pages/error', { title: 'Action Not Permitted', statusCode: guard.statusCode, message: guard.message });
    }

    if (Number(target.is_anonymized) === 1) {
      setFlash(req, 'danger', 'Permanently anonymized accounts cannot be reactivated.');
      return res.redirect(`/admin/users/${targetId}`);
    }

    const reason = String(req.body.reason || 'Administrative reactivation').trim().slice(0, 500);
    await db.execute(
      `UPDATE users
       SET account_status = 'active',
           suspended_at = NULL, suspended_by = NULL, suspension_reason = NULL, suspension_expires_at = NULL,
           deleted_at = NULL, deleted_by = NULL, deletion_reason = NULL
       WHERE id = ?`,
      [targetId]
    );

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.reactivate',
      entityType: 'user',
      entityId: targetId,
      req,
      reason,
      details: { previous_status: target.account_status, was_soft_deleted: Boolean(target.deleted_at) }
    });

    setFlash(req, 'success', `User ${target.full_name} (#${targetId}) has been reactivated. Login remains subject to email verification.`);
    return res.redirect(req.body.return_to === 'list' ? '/admin/users' : `/admin/users/${targetId}`);
  } catch (err) {
    return next(err);
  }
}

async function adminResendVerification(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);
    const redirectBack = req.body.return_to === 'list' ? '/admin/users' : `/admin/users/${targetId}`;

    if (!target || target.deleted_at || Number(target.is_anonymized) === 1) {
      setFlash(req, 'danger', 'Cannot resend verification email for a deleted account.');
      return res.redirect(redirectBack);
    }

    if (Number(target.is_email_verified) === 1) {
      setFlash(req, 'info', `${target.email} is already verified.`);
      return res.redirect(redirectBack);
    }

    // Respect per-account resend cooldown & max attempts (never bypass)
    const lastSentMs = authController.parseUtcDateTime(target.email_verification_sent_at);
    const elapsedMs = lastSentMs ? Date.now() - lastSentMs : Number.MAX_SAFE_INTEGER;
    let currentAttempts = Number(target.verification_attempts || 0);
    if (lastSentMs && elapsedMs > authController.EMAIL_VERIFY_TTL_MS && currentAttempts > 0) {
      await db.execute('UPDATE users SET verification_attempts = 0 WHERE id = ?', [targetId]);
      currentAttempts = 0;
    }

    if (currentAttempts >= authController.MAX_VERIFICATION_ATTEMPTS) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.resend_verification', entityType: 'user', entityId: targetId, req, status: 'failure', reason: 'Max verification attempts reached' });
      setFlash(req, 'warning', 'Maximum verification email attempts reached for this user within 24 hours.');
      return res.redirect(redirectBack);
    }

    if (lastSentMs && elapsedMs < authController.RESEND_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((authController.RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      setFlash(req, 'warning', `Resend cooldown active: please wait ${waitSec} second(s) before resending to ${target.email}.`);
      return res.redirect(redirectBack);
    }

    const issued = await authController.issueEmailVerificationToken(target, req, { incrementAttempts: true });

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.resend_verification',
      entityType: 'user',
      entityId: targetId,
      req,
      status: issued.mailSent ? 'success' : 'failure',
      details: {
        mailConfigured: issued.mailConfigured,
        mailSent: issued.mailSent,
        mailError: issued.mailError || null
      }
    });

    if (issued.mailSent) {
      setFlash(req, 'success', `Verification email sent via SMTP to ${target.email}.`);
    } else if (!issued.mailConfigured) {
      setFlash(req, 'warning', `Verification token generated for ${target.email}, but external SMTP is not configured (no external email was sent). Configure SMTP in .env and verify in Settings.`);
    } else {
      setFlash(req, 'danger', `SMTP delivery failed for ${target.email}: ${issued.mailError || 'check SMTP Diagnostics in Settings.'}`);
    }

    return res.redirect(redirectBack);
  } catch (err) {
    return next(err);
  }
}

async function adminResetVerification(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);

    const guard = await evaluateTargetGuard(req.user, target, 'reset_verification');
    if (!guard.allowed) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.reset_verification', entityType: 'user', entityId: targetId, req, status: 'failure', reason: guard.message });
      return res.status(guard.statusCode).render('pages/error', { title: 'Action Not Permitted', statusCode: guard.statusCode, message: guard.message });
    }

    const confirmText = String(req.body.confirm_reset || '').trim();
    const reason = String(req.body.reason || '').trim().slice(0, 500);
    if (confirmText !== 'RESET' || reason.length < 3) {
      setFlash(req, 'danger', 'Type RESET and provide a reason (min 3 characters) to reset email verification status.');
      return res.redirect(`/admin/users/${targetId}`);
    }

    await db.execute(
      `UPDATE users
       SET is_email_verified = 0,
           email_verified_at = NULL,
           email_verification_token_hash = NULL,
           email_verification_expires_at = NULL,
           email_verification_sent_at = NULL,
           verification_attempts = 0,
           user_verification_status = CASE
             WHEN is_identity_verified = 1 THEN 'identity_verified'
             WHEN is_phone_verified = 1 THEN 'phone_verified'
             ELSE 'unverified'
           END
       WHERE id = ?`,
      [targetId]
    );

    const revoked = await sessionControlService.invalidateUserSessions(targetId);

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.reset_verification',
      entityType: 'user',
      entityId: targetId,
      req,
      reason,
      details: { sessionsRevoked: revoked.sessionsRevoked }
    });

    setFlash(req, 'warning', `Email verification status reset for ${target.email}. Active sessions (${revoked.sessionsRevoked}) were invalidated; the user must verify their email again before logging in.`);
    return res.redirect(`/admin/users/${targetId}`);
  } catch (err) {
    return next(err);
  }
}

async function deactivateUser(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);

    const guard = await evaluateTargetGuard(req.user, target, 'deactivate');
    if (!guard.allowed) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.deactivate', entityType: 'user', entityId: targetId, req, status: 'failure', reason: guard.message });
      return res.status(guard.statusCode).render('pages/error', { title: 'Deactivation Blocked', statusCode: guard.statusCode, message: guard.message });
    }

    const confirmAction = String(req.body.confirm_deactivate || '').trim();
    const reason = String(req.body.reason || '').trim().slice(0, 500);
    if (confirmAction !== 'DEACTIVATE' || reason.length < 3) {
      setFlash(req, 'danger', 'Please type DEACTIVATE and provide a reason to soft-delete this account.');
      return res.redirect(`/admin/users/${targetId}`);
    }

    const nowUtc = authController.toUtcDateTime(Date.now());
    await db.transaction(async (tx) => {
      await tx.execute(
        `UPDATE users
         SET account_status = 'deactivated', deleted_at = ?, deleted_by = ?, deletion_reason = ?
         WHERE id = ?`,
        [nowUtc, req.user.id, reason, targetId]
      );
      await tx.execute('DELETE FROM password_resets WHERE user_id = ?', [targetId]);
    });

    const revoked = await sessionControlService.invalidateUserSessions(targetId);

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.deactivate',
      entityType: 'user',
      entityId: targetId,
      req,
      reason,
      details: { mode: 'soft_delete', sessionsRevoked: revoked.sessionsRevoked }
    });

    setFlash(req, 'warning', `User ${target.full_name} (#${targetId}) has been soft-deleted/deactivated. Related reports and audit logs remain intact.`);
    return res.redirect('/admin/users');
  } catch (err) {
    return next(err);
  }
}

function safeUnlinkUpload(relativeUrl) {
  if (!relativeUrl || typeof relativeUrl !== 'string') return false;
  const basename = path.basename(relativeUrl);
  if (!basename || basename.includes('..') || basename.startsWith('demo-')) return false;
  const candidate = path.resolve(env.uploads.publicDir, basename);
  if (!candidate.startsWith(path.resolve(env.uploads.publicDir))) return false;
  if (fs.existsSync(candidate)) {
    try {
      fs.unlinkSync(candidate);
      return true;
    } catch (_) {
      return false;
    }
  }
  return false;
}

async function permanentDeleteUser(req, res, next) {
  try {
    const targetId = parsePositiveId(req.params.id);
    if (!targetId) return res.status(404).redirect('/admin/users');
    const target = await fetchUserWithRole(targetId);
    const redirectBack = req.body.return_to === 'list' ? '/admin/users' : `/admin/users/${targetId}`;

    const guard = await evaluateTargetGuard(req.user, target, 'delete_permanent');
    if (!guard.allowed) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.permanent_delete', entityType: 'user', entityId: targetId, req, status: 'failure', reason: guard.message });
      return res.status(guard.statusCode).render('pages/error', { title: 'Deletion Blocked', statusCode: guard.statusCode, message: guard.message });
    }

    const confirmText = String(req.body.confirm_text || '').trim();
    const reason = String(req.body.reason || '').trim().slice(0, 500);
    const adminPassword = String(req.body.admin_password || '');

    if (confirmText !== 'DELETE') {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.permanent_delete', entityType: 'user', entityId: targetId, req, status: 'failure', reason: 'Missing DELETE confirmation text' });
      setFlash(req, 'danger', 'Permanent deletion aborted: you must type DELETE in all caps to confirm.');
      return res.redirect(redirectBack);
    }

    if (reason.length < 3) {
      setFlash(req, 'danger', 'Please provide a reason (min 3 characters) for permanent deletion.');
      return res.redirect(redirectBack);
    }

    // Re-authenticate the acting administrator before permanent deletion
    const actorRow = await db.queryOne('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!adminPassword || !actorRow || !(await bcrypt.compare(adminPassword, actorRow.password_hash))) {
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.user.permanent_delete', entityType: 'user', entityId: targetId, req, status: 'failure', reason: 'Administrator password re-authentication failed' });
      setFlash(req, 'danger', 'Administrator password verification failed. Permanent deletion aborted.');
      return res.redirect(redirectBack);
    }

    let deletionMode = 'hard_delete';
    let unlinkedAvatar = false;
    let depSummary = null;

    await db.transaction(async (tx) => {
      depSummary = await getUserDependencySummary(targetId, tx);

      // Re-verify last super_admin protection inside the transaction against concurrent operations
      if (target.role_name === 'super_admin') {
        const superCount = await countActiveSuperAdmins(tx);
        if (superCount <= 1) {
          throw new Error('Cannot delete the last active Super Admin.');
        }
      }

      // Check whether any public uploaded item images are owned solely by user (only when hard-deleting)
      let avatarToClean = null;

      if (depSummary.totalOperational === 0) {
        // Safe hard delete: user has no operational FK-blocking records
        deletionMode = 'hard_delete';
        await tx.execute('UPDATE audit_logs SET actor_id = NULL WHERE actor_id = ?', [targetId]);
        await tx.execute('UPDATE claims SET reviewer_id = NULL WHERE reviewer_id = ?', [targetId]);
        await tx.execute('UPDATE fraud_flags SET user_id = NULL WHERE user_id = ?', [targetId]);
        await tx.execute('UPDATE fraud_flags SET reviewed_by = NULL WHERE reviewed_by = ?', [targetId]);
        await tx.execute('UPDATE organizations SET verified_by = NULL WHERE verified_by = ?', [targetId]);
        await tx.execute('UPDATE platform_settings SET updated_by = NULL WHERE updated_by = ?', [targetId]);
        await tx.execute('UPDATE user_reports SET reported_user_id = NULL WHERE reported_user_id = ?', [targetId]);
        await tx.execute('UPDATE user_reports SET reviewed_by = NULL WHERE reviewed_by = ?', [targetId]);

        await tx.execute('DELETE FROM notifications WHERE user_id = ?', [targetId]);
        await tx.execute('DELETE FROM organization_members WHERE user_id = ?', [targetId]);
        await tx.execute('DELETE FROM password_resets WHERE user_id = ?', [targetId]);
        await tx.execute('DELETE FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?', [targetId, targetId]);
        await tx.execute('DELETE FROM user_profiles WHERE user_id = ?', [targetId]);
        await tx.execute('DELETE FROM users WHERE id = ?', [targetId]);
      } else {
        // Safe anonymization + PII erasure preserving FK integrity for reports, claims, messages, recoveries, and audit history
        deletionMode = 'anonymized_erasure';
        const anonEmail = `deleted-${targetId}-${crypto.randomBytes(4).toString('hex')}@deleted.invalid`;
        const nowUtc = authController.toUtcDateTime(Date.now());

        await tx.execute(
          `UPDATE users
           SET full_name = ?,
               email = ?,
               phone = NULL,
               password_hash = '!DELETED_ACCOUNT!',
               user_verification_status = 'unverified',
               is_email_verified = 0,
               email_verified_at = NULL,
               email_verification_token_hash = NULL,
               email_verification_expires_at = NULL,
               email_verification_sent_at = NULL,
               verification_attempts = 0,
               is_phone_verified = 0,
               is_identity_verified = 0,
               account_status = 'deactivated',
               suspended_at = NULL,
               suspended_by = NULL,
               suspension_reason = NULL,
               suspension_expires_at = NULL,
               deleted_at = ?,
               deleted_by = ?,
               deletion_reason = ?,
               is_anonymized = 1
           WHERE id = ?`,
          [`Deleted User #${targetId}`, anonEmail, nowUtc, req.user.id, reason, targetId]
        );
        await tx.execute(
          `UPDATE user_profiles
           SET bio = NULL, division_id = NULL, district_id = NULL, upazila_id = NULL
           WHERE user_id = ?`,
          [targetId]
        );
        await tx.execute('DELETE FROM notifications WHERE user_id = ?', [targetId]);
        await tx.execute('DELETE FROM password_resets WHERE user_id = ?', [targetId]);
        await tx.execute('DELETE FROM user_blocks WHERE blocker_id = ? OR blocked_id = ?', [targetId, targetId]);
        await tx.execute('DELETE FROM organization_members WHERE user_id = ?', [targetId]);

        // Close still-open unrecovered reports owned by the anonymized user without destroying matched/recovered/claimed cases
        await tx.execute(
          "UPDATE lost_reports SET report_status = 'closed' WHERE user_id = ? AND report_status IN ('draft','pending_review','published')",
          [targetId]
        );
        await tx.execute(
          "UPDATE found_reports SET report_status = 'closed' WHERE user_id = ? AND report_status IN ('draft','pending_review','published')",
          [targetId]
        );
      }

      if (avatarToClean) {
        unlinkedAvatar = safeUnlinkUpload(avatarToClean);
      }
    });

    const revoked = await sessionControlService.invalidateUserSessions(targetId);

    await auditService.logAudit({
      actorId: req.user.id,
      action: deletionMode === 'hard_delete' ? 'admin.user.permanent_delete' : 'admin.user.permanent_delete_anonymized',
      entityType: 'user',
      entityId: targetId,
      req,
      reason,
      status: 'success',
      details: {
        mode: deletionMode,
        previousRole: target.role_name,
        dependencies: depSummary,
        unlinkedAvatar,
        sessionsRevoked: revoked.sessionsRevoked
      }
    });

    if (deletionMode === 'hard_delete') {
      setFlash(req, 'success', `User #${targetId} (${target.full_name}) was permanently deleted. Audit history was preserved.`);
    } else {
      setFlash(
        req,
        'success',
        `User #${targetId} had ${depSummary.totalOperational} linked operational record(s) (reports/claims/messages/recoveries). All personal data and credentials were permanently anonymized and erased while preserving database integrity and audit logs.`
      );
    }

    return res.redirect('/admin/users');
  } catch (err) {
    return next(err);
  }
}

async function bulkUserAction(req, res, next) {
  try {
    const bulkAction = String(req.body.bulk_action || '').trim().toLowerCase();
    const confirmBulk = String(req.body.confirm_bulk || '').trim();
    const reason = String(req.body.bulk_reason || '').trim().slice(0, 500);

    // Strictly allow ONLY non-permanent bulk actions (never bulk permanent delete)
    if (!['suspend', 'reactivate', 'resend_verification'].includes(bulkAction)) {
      setFlash(req, 'danger', 'Unsupported bulk action selected.');
      return res.redirect('/admin/users');
    }

    if (confirmBulk !== '1') {
      setFlash(req, 'danger', 'Explicit bulk confirmation is required.');
      return res.redirect('/admin/users');
    }

    if (bulkAction === 'suspend' && reason.length < 3) {
      setFlash(req, 'danger', 'Please provide a reason (min 3 characters) when suspending multiple accounts.');
      return res.redirect('/admin/users');
    }

    let rawIds = req.body.user_ids;
    if (typeof rawIds === 'string') {
      rawIds = rawIds.split(',');
    }
    const ids = Array.isArray(rawIds)
      ? Array.from(new Set(rawIds.map(parsePositiveId).filter(Boolean))).slice(0, 100)
      : [];

    if (ids.length === 0) {
      setFlash(req, 'warning', 'Select at least one user to apply a bulk action.');
      return res.redirect('/admin/users');
    }

    let processed = 0;
    let skippedProtected = 0;
    let skippedOther = 0;
    const nowUtc = authController.toUtcDateTime(Date.now());

    // Process in safe batches of 20
    const batchSize = 20;
    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      for (const targetId of batch) {
        const target = await fetchUserWithRole(targetId);
        if (!target) {
          skippedOther += 1;
          continue;
        }

        // Always exclude self, original admin, super_admins, and any admin when actor is not super_admin
        if (
          Number(target.id) === Number(req.user.id) ||
          Number(target.id) === 1 ||
          target.role_name === 'super_admin' ||
          (ADMIN_TIER_ROLES.includes(target.role_name) && !isSuperAdmin(req.user)) ||
          (target.role_name === 'moderator' && !isAdminRole(req.user))
        ) {
          skippedProtected += 1;
          continue;
        }

        if (bulkAction === 'suspend') {
          if (target.deleted_at || target.account_status === 'suspended') {
            skippedOther += 1;
            continue;
          }
          await db.execute(
            `UPDATE users SET account_status = 'suspended', suspended_at = ?, suspended_by = ?, suspension_reason = ?, suspension_expires_at = NULL WHERE id = ?`,
            [nowUtc, req.user.id, reason, targetId]
          );
          const revoked = await sessionControlService.invalidateUserSessions(targetId);
          await auditService.logAudit({
            actorId: req.user.id,
            action: 'admin.user.bulk_suspend',
            entityType: 'user',
            entityId: targetId,
            req,
            reason,
            details: { sessionsRevoked: revoked.sessionsRevoked }
          });
          processed += 1;
        } else if (bulkAction === 'reactivate') {
          if (Number(target.is_anonymized) === 1 || (target.account_status === 'active' && !target.deleted_at)) {
            skippedOther += 1;
            continue;
          }
          await db.execute(
            `UPDATE users SET account_status = 'active', suspended_at = NULL, suspended_by = NULL, suspension_reason = NULL, suspension_expires_at = NULL, deleted_at = NULL, deleted_by = NULL, deletion_reason = NULL WHERE id = ?`,
            [targetId]
          );
          await auditService.logAudit({
            actorId: req.user.id,
            action: 'admin.user.bulk_reactivate',
            entityType: 'user',
            entityId: targetId,
            req,
            reason: reason || 'Bulk administrative reactivation'
          });
          processed += 1;
        } else if (bulkAction === 'resend_verification') {
          if (Number(target.is_email_verified) === 1 || target.deleted_at || Number(target.is_anonymized) === 1) {
            skippedOther += 1;
            continue;
          }
          const lastSentMs = authController.parseUtcDateTime(target.email_verification_sent_at);
          if (lastSentMs && (Date.now() - lastSentMs) < authController.RESEND_COOLDOWN_MS) {
            skippedOther += 1;
            continue;
          }
          if (Number(target.verification_attempts || 0) >= authController.MAX_VERIFICATION_ATTEMPTS) {
            skippedOther += 1;
            continue;
          }
          const issued = await authController.issueEmailVerificationToken(target, req, { incrementAttempts: true });
          await auditService.logAudit({
            actorId: req.user.id,
            action: 'admin.user.bulk_resend_verification',
            entityType: 'user',
            entityId: targetId,
            req,
            status: issued.mailSent ? 'success' : 'failure',
            details: { mailConfigured: issued.mailConfigured, mailSent: issued.mailSent }
          });
          processed += 1;
        }
      }
    }

    setFlash(
      req,
      processed > 0 ? 'success' : 'info',
      `Bulk action (${bulkAction.replace('_', ' ')}): ${processed} account(s) processed, ${skippedProtected} protected account(s) skipped, ${skippedOther} ineligible/cooldown account(s) skipped.`
    );
    return res.redirect('/admin/users');
  } catch (err) {
    return next(err);
  }
}

async function postSmtpTestConnection(req, res, next) {
  try {
    mailService.reloadProjectEnv();
    const result = await mailService.verifySmtpConnection();

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.smtp.test_connection',
      entityType: 'smtp',
      req,
      status: result.ok ? 'success' : 'failure',
      reason: result.message,
      details: { category: result.category }
    });

    setFlash(req, result.ok ? 'success' : 'danger', result.message);
    return res.redirect('/admin/settings#smtp-diagnostics');
  } catch (err) {
    return next(err);
  }
}

async function postSmtpSendTestEmail(req, res, next) {
  try {
    mailService.reloadProjectEnv();
    const targetEmail = String(req.body.test_email || '').trim().toLowerCase();
    const result = await mailService.sendTestEmail(targetEmail);

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.smtp.send_test_email',
      entityType: 'smtp',
      req,
      status: result.ok ? 'success' : 'failure',
      reason: result.message,
      details: { targetEmail, category: result.category }
    });

    setFlash(req, result.ok ? 'success' : 'danger', result.message);
    return res.redirect('/admin/settings#smtp-diagnostics');
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listUsers,
  exportUsersCsv,
  getUserDetails,
  editUser,
  updateUserRole,
  suspendUser,
  reactivateUser,
  adminResendVerification,
  adminResetVerification,
  deactivateUser,
  permanentDeleteUser,
  bulkUserAction,
  postSmtpTestConnection,
  postSmtpSendTestEmail
};
