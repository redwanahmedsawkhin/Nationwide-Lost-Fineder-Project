'use strict';

const db = require('../config/database');
const { setFlash } = require('../middleware/auth');
const auditService = require('../services/auditService');
const notificationService = require('../services/notificationService');
const mailService = require('../services/mailService');
const adminExtendedController = require('./adminExtendedController');

async function getAdminDashboard(req, res, next) {
  try {
    const analytics = await adminExtendedController.computeAdminAnalytics(req.query.days || 'all');

    const [recentAudit] = await db.query(
      `SELECT al.*, u.full_name AS actor_name
       FROM audit_logs al LEFT JOIN users u ON al.actor_id = u.id
       ORDER BY al.created_at DESC LIMIT 12`
    );

    const [topContributors] = await db.query(
      `SELECT u.id, u.full_name, COALESCE(SUM(ce.points), 0) AS total_points,
              COALESCE(up.recovery_count, 0) AS recovery_count
       FROM users u
       LEFT JOIN contribution_events ce ON ce.user_id = u.id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.deleted_at IS NULL
       GROUP BY u.id, u.full_name, up.recovery_count
       HAVING COALESCE(SUM(ce.points), 0) > 0 OR COALESCE(up.recovery_count, 0) > 0
       ORDER BY total_points DESC, recovery_count DESC
       LIMIT 6`
    );

    return res.render('admin/dashboard', {
      title: 'Admin Dashboard — LostFinder Bangladesh',
      activeTab: 'overview',
      daysKey: analytics.daysKey,
      dateLabel: analytics.dateLabel,
      kpis: analytics.kpis,
      categoryChart: analytics.categoryChart,
      divisionChart: analytics.divisionChart,
      districtChart: analytics.districtChart,
      monthlyChart: analytics.monthlyChart,
      topContributors,
      recentAudit
    });
  } catch (err) {
    return next(err);
  }
}

async function listUsers(req, res, next) {
  try {
    const [users] = await db.query(
      `SELECT u.id, u.full_name, u.email, u.phone, r.name AS role_name, r.display_name AS role_display_name,
              u.user_verification_status, u.is_email_verified, u.is_phone_verified, u.is_identity_verified,
              u.account_status, u.is_demo, u.created_at, up.recovery_count
       FROM users u
       JOIN roles r ON u.role_id = r.id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.deleted_at IS NULL
       ORDER BY u.created_at DESC LIMIT 200`
    );
    const [roles] = await db.query('SELECT id, name, display_name FROM roles ORDER BY id ASC');
    return res.render('admin/users', {
      title: 'User Management — Admin',
      activeTab: 'users',
      users,
      roles
    });
  } catch (err) {
    return next(err);
  }
}

async function updateUserAdmin(req, res, next) {
  try {
    const targetId = Number(req.params.id);
    const { account_status, user_verification_status, role_id } = req.body;
    if (targetId === Number(req.user.id) && account_status && account_status !== 'active') {
      setFlash(req, 'danger', 'You cannot suspend or deactivate your own administrator account.');
      return res.redirect('/admin/users');
    }

    const validStatuses = ['active', 'suspended', 'deactivated'];
    const validVerif = ['unverified', 'phone_verified', 'email_verified', 'identity_verified'];

    if (validStatuses.includes(account_status)) {
      await db.execute('UPDATE users SET account_status = ? WHERE id = ?', [account_status, targetId]);
    }
    if (validVerif.includes(user_verification_status)) {
      const isIdv = user_verification_status === 'identity_verified' ? 1 : 0;
      await db.execute(
        'UPDATE users SET user_verification_status = ?, is_identity_verified = CASE WHEN ? = 1 THEN 1 ELSE is_identity_verified END WHERE id = ?',
        [user_verification_status, isIdv, targetId]
      );
    }
    if (role_id) {
      await db.execute('UPDATE users SET role_id = ? WHERE id = ?', [Number(role_id), targetId]);
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.user.update',
      entityType: 'user',
      entityId: targetId,
      req,
      details: { account_status, user_verification_status, role_id }
    });

    setFlash(req, 'success', 'User record updated.');
    return res.redirect('/admin/users');
  } catch (err) {
    return next(err);
  }
}

async function listReportsAdmin(req, res, next) {
  try {
    const type = req.query.type === 'found' ? 'found' : 'lost';
    const table = type === 'found' ? 'found_reports' : 'lost_reports';
    const dateCol = type === 'found' ? 'found_date' : 'lost_date';

    const [reports] = await db.query(
      `SELECT r.id, r.case_id, r.report_status, r.${dateCol} AS event_date, r.approximate_location, r.is_demo, r.created_at,
              i.item_name, i.brand, c.name AS category_name, ds.name AS district_name, u.full_name AS reporter_name
       FROM ${table} r
       JOIN items i ON r.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON r.district_id = ds.id
       JOIN users u ON r.user_id = u.id
       WHERE r.deleted_at IS NULL
       ORDER BY r.created_at DESC LIMIT 200`
    );

    return res.render('admin/reports', {
      title: `${type === 'lost' ? 'Lost' : 'Found'} Report Moderation — Admin`,
      activeTab: type === 'lost' ? 'lost_reports' : 'found_reports',
      reportType: type,
      reports
    });
  } catch (err) {
    return next(err);
  }
}

async function moderateReport(req, res, next) {
  try {
    const type = req.params.type === 'found' ? 'found' : 'lost';
    const id = Number(req.params.id);
    const { report_status, moderation_notes } = req.body;
    const allowed = ['pending_review', 'published', 'matched', 'under_verification', 'recovered', 'closed', 'rejected'];
    if (!allowed.includes(report_status)) {
      setFlash(req, 'danger', 'Invalid report status.');
      return res.redirect(`/admin/reports?type=${type}`);
    }

    const table = type === 'found' ? 'found_reports' : 'lost_reports';
    const row = await db.queryOne(`SELECT id, case_id, user_id FROM ${table} WHERE id = ?`, [id]);
    if (!row) return res.status(404).redirect(`/admin/reports?type=${type}`);

    await db.execute(
      `UPDATE ${table} SET report_status = ?, moderation_notes = ? WHERE id = ?`,
      [report_status, moderation_notes || null, id]
    );

    if (report_status === 'published' || report_status === 'rejected') {
      await notificationService.createNotification({
        userId: row.user_id,
        type: report_status === 'published' ? 'report_approved' : 'report_rejected',
        title: `Report ${row.case_id} ${report_status === 'published' ? 'Approved' : 'Rejected'}`,
        message: moderation_notes || `Your ${type} report (${row.case_id}) status was updated to ${report_status}.`,
        linkUrl: `/${type}/${id}`
      });
    }

    await auditService.logAudit({
      actorId: req.user.id,
      action: `admin.${type}_report.moderate`,
      entityType: `${type}_report`,
      entityId: id,
      req,
      details: { report_status, moderation_notes }
    });

    setFlash(req, 'success', `Report ${row.case_id} updated to ${report_status}.`);
    return res.redirect(`/admin/reports?type=${type}`);
  } catch (err) {
    return next(err);
  }
}

async function listClaimsAdmin(req, res, next) {
  try {
    const [claims] = await db.query(
      `SELECT cl.*,
              COALESCE(fr.case_id, lr.case_id) AS found_case_id,
              COALESCE(fi.item_name, li.item_name) AS item_name,
              u.full_name AS claimant_name,
              COALESCE(f.full_name, lo.full_name) AS finder_name
       FROM claims cl
       LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
       LEFT JOIN items fi ON fr.item_id = fi.id
       LEFT JOIN users f ON fr.user_id = f.id
       LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
       LEFT JOIN items li ON lr.item_id = li.id
       LEFT JOIN users lo ON lr.user_id = lo.id
       JOIN users u ON cl.claimant_id = u.id
       ORDER BY cl.is_disputed DESC, cl.created_at DESC LIMIT 200`
    );

    return res.render('admin/claims', {
      title: 'Claims & Disputes — Admin',
      activeTab: 'claims',
      claims
    });
  } catch (err) {
    return next(err);
  }
}

async function listCategoriesAdmin(req, res, next) {
  try {
    const [categories] = await db.query('SELECT * FROM categories ORDER BY sort_order ASC, id ASC');
    return res.render('admin/categories', {
      title: 'Category Management — Admin',
      activeTab: 'categories',
      categories
    });
  } catch (err) {
    return next(err);
  }
}

async function createOrUpdateCategory(req, res, next) {
  try {
    const { id, name, name_bn, icon, description, is_active, sort_order } = req.body;
    if (!name || String(name).trim().length < 2) {
      setFlash(req, 'danger', 'Category name is required.');
      return res.redirect('/admin/categories');
    }
    const slug = String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    if (id) {
      await db.execute(
        `UPDATE categories SET name = ?, name_bn = ?, icon = ?, description = ?, is_active = ?, sort_order = ? WHERE id = ?`,
        [String(name).trim(), name_bn || null, icon || 'bi-box-seam', description || null, is_active === '1' ? 1 : 0, Number(sort_order || 0), Number(id)]
      );
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.category.update', entityType: 'category', entityId: Number(id), req });
      setFlash(req, 'success', 'Category updated.');
    } else {
      const resCat = await db.execute(
        `INSERT INTO categories (name, name_bn, slug, icon, description, is_active, sort_order) VALUES (?, ?, ?, ?, ?, 1, ?)`,
        [String(name).trim(), name_bn || null, slug, icon || 'bi-box-seam', description || null, Number(sort_order || 99)]
      );
      await auditService.logAudit({ actorId: req.user.id, action: 'admin.category.create', entityType: 'category', entityId: resCat.insertId, req });
      setFlash(req, 'success', 'Category added.');
    }
    return res.redirect('/admin/categories');
  } catch (err) {
    return next(err);
  }
}

async function listLocationsAdmin(req, res, next) {
  try {
    const [divisions] = await db.query(
      `SELECT dv.*, (SELECT COUNT(*) FROM districts d WHERE d.division_id = dv.id) AS district_count
       FROM divisions dv ORDER BY dv.name ASC`
    );
    const [districts] = await db.query(
      `SELECT d.*, dv.name AS division_name, (SELECT COUNT(*) FROM upazilas u WHERE u.district_id = d.id) AS upazila_count
       FROM districts d JOIN divisions dv ON d.division_id = dv.id ORDER BY dv.name ASC, d.name ASC`
    );
    return res.render('admin/locations', {
      title: 'Bangladesh Locations — Admin',
      activeTab: 'locations',
      divisions,
      districts
    });
  } catch (err) {
    return next(err);
  }
}

async function addUpazilaAdmin(req, res, next) {
  try {
    const { district_id, name, name_bn } = req.body;
    if (!district_id || !name) {
      setFlash(req, 'danger', 'District and Upazila name are required.');
      return res.redirect('/admin/locations');
    }
    await db.execute(
      `INSERT IGNORE INTO upazilas (district_id, name, name_bn) VALUES (?, ?, ?)`,
      [Number(district_id), String(name).trim(), name_bn || null]
    );
    await auditService.logAudit({ actorId: req.user.id, action: 'admin.location.add_upazila', entityType: 'upazila', req, details: { district_id, name } });
    setFlash(req, 'success', `Upazila "${name}" added.`);
    return res.redirect('/admin/locations');
  } catch (err) {
    return next(err);
  }
}

async function listFraudAndSafetyAdmin(req, res, next) {
  try {
    const [fraudFlags] = await db.query(
      `SELECT ff.*, u.full_name AS user_name
       FROM fraud_flags ff LEFT JOIN users u ON ff.user_id = u.id
       ORDER BY CASE WHEN ff.status = 'open' THEN 0 ELSE 1 END, ff.created_at DESC LIMIT 150`
    );
    const [userReports] = await db.query(
      `SELECT ur.*, rep.full_name AS reporter_name, tgt.full_name AS reported_name
       FROM user_reports ur
       JOIN users rep ON ur.reporter_id = rep.id
       LEFT JOIN users tgt ON ur.reported_user_id = tgt.id
       ORDER BY CASE WHEN ur.status = 'open' THEN 0 ELSE 1 END, ur.created_at DESC LIMIT 150`
    );

    return res.render('admin/safety', {
      title: 'Fraud Flags & Safety Reports — Admin',
      activeTab: 'safety',
      fraudFlags,
      userReports
    });
  } catch (err) {
    return next(err);
  }
}

async function reviewFraudFlag(req, res, next) {
  try {
    const id = Number(req.params.id);
    const { status, review_notes } = req.body;
    if (!['open', 'reviewed_safe', 'confirmed_abuse', 'appealed'].includes(status)) {
      return res.redirect('/admin/safety');
    }
    await db.execute(
      `UPDATE fraud_flags SET status = ?, reviewed_by = ?, review_notes = ? WHERE id = ?`,
      [status, req.user.id, review_notes || null, id]
    );
    await auditService.logAudit({ actorId: req.user.id, action: 'admin.fraud_flag.review', entityType: 'fraud_flag', entityId: id, req, details: { status } });
    setFlash(req, 'success', 'Fraud flag reviewed.');
    return res.redirect('/admin/safety');
  } catch (err) {
    return next(err);
  }
}

async function reviewUserReport(req, res, next) {
  try {
    const id = Number(req.params.id);
    const { status, resolution_notes } = req.body;
    if (!['open', 'under_review', 'resolved', 'dismissed'].includes(status)) {
      return res.redirect('/admin/safety');
    }
    await db.execute(
      `UPDATE user_reports SET status = ?, reviewed_by = ?, resolution_notes = ? WHERE id = ?`,
      [status, req.user.id, resolution_notes || null, id]
    );
    await auditService.logAudit({ actorId: req.user.id, action: 'admin.user_report.review', entityType: 'user_report', entityId: id, req, details: { status } });
    setFlash(req, 'success', 'Safety report updated.');
    return res.redirect('/admin/safety');
  } catch (err) {
    return next(err);
  }
}

async function listOrganizationsAdmin(req, res, next) {
  try {
    const [organizations] = await db.query(
      `SELECT o.*, dv.name AS division_name, ds.name AS district_name, v.full_name AS verified_by_name
       FROM organizations o
       LEFT JOIN divisions dv ON o.division_id = dv.id
       LEFT JOIN districts ds ON o.district_id = ds.id
       LEFT JOIN users v ON o.verified_by = v.id
       ORDER BY o.created_at DESC`
    );
    const [divisions] = await db.query('SELECT id, name FROM divisions ORDER BY name ASC');
    return res.render('admin/organizations', {
      title: 'Verified Organizations — Admin',
      activeTab: 'organizations',
      organizations,
      divisions
    });
  } catch (err) {
    return next(err);
  }
}

async function updateOrganizationAdmin(req, res, next) {
  try {
    const id = Number(req.params.id);
    const { verification_status, evidence_notes } = req.body;
    if (!['pending', 'verified', 'rejected', 'suspended'].includes(verification_status)) {
      return res.redirect('/admin/organizations');
    }
    // Require supporting evidence notes before approving an organization as officially verified
    if (verification_status === 'verified' && (!evidence_notes || String(evidence_notes).trim().length < 10)) {
      setFlash(req, 'danger', 'Supporting verification evidence notes (min 10 chars) are required before approving an organization.');
      return res.redirect('/admin/organizations');
    }
    await db.execute(
      `UPDATE organizations
       SET verification_status = ?, evidence_notes = COALESCE(?, evidence_notes),
           verified_by = CASE WHEN ? = 'verified' THEN ? ELSE verified_by END,
           verified_at = CASE WHEN ? = 'verified' THEN NOW() ELSE verified_at END
       WHERE id = ?`,
      [verification_status, evidence_notes || null, verification_status, req.user.id, verification_status, id]
    );
    await auditService.logAudit({ actorId: req.user.id, action: 'admin.organization.update', entityType: 'organization', entityId: id, req, details: { verification_status } });
    setFlash(req, 'success', `Organization status updated to ${verification_status}.`);
    return res.redirect('/admin/organizations');
  } catch (err) {
    return next(err);
  }
}

async function getSettingsAndAuditAdmin(req, res, next) {
  try {
    const [settings] = await db.query('SELECT * FROM platform_settings ORDER BY setting_key ASC');
    const [auditLogs] = await db.query(
      `SELECT al.*, u.full_name AS actor_name, u.email AS actor_email
       FROM audit_logs al LEFT JOIN users u ON al.actor_id = u.id
       ORDER BY al.created_at DESC LIMIT 150`
    );
    return res.render('admin/settings', {
      title: 'Platform Settings, SMTP & Audit Logs — Admin',
      activeTab: 'settings',
      settings,
      auditLogs,
      smtpDiag: mailService.getSmtpDiagnostics({ reloadEnv: true }),
      devOutbox: mailService.getDevOutboxEntries(15)
    });
  } catch (err) {
    return next(err);
  }
}

async function updateSettingAdmin(req, res, next) {
  try {
    const { setting_key, setting_value } = req.body;
    if (!setting_key) return res.redirect('/admin/settings');
    await db.execute(
      `UPDATE platform_settings SET setting_value = ?, updated_by = ? WHERE setting_key = ?`,
      [String(setting_value), req.user.id, String(setting_key)]
    );
    await auditService.logAudit({
      actorId: req.user.id,
      action: 'admin.setting.update',
      entityType: 'platform_setting',
      req,
      details: { setting_key, setting_value }
    });
    setFlash(req, 'success', `Setting "${setting_key}" saved.`);
    return res.redirect('/admin/settings');
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getAdminDashboard,
  listUsers,
  updateUserAdmin,
  listReportsAdmin,
  moderateReport,
  listClaimsAdmin,
  listCategoriesAdmin,
  createOrUpdateCategory,
  listLocationsAdmin,
  addUpazilaAdmin,
  listFraudAndSafetyAdmin,
  reviewFraudFlag,
  reviewUserReport,
  listOrganizationsAdmin,
  updateOrganizationAdmin,
  getSettingsAndAuditAdmin,
  updateSettingAdmin
};
