'use strict';

const db = require('../config/database');
const env = require('../config/environment');
const notificationService = require('../services/notificationService');
const auditService = require('../services/auditService');
const { sanitizeRedirectUrl } = require('../utils/safeRedirect');

const ADMIN_ROLES = ['super_admin', 'admin'];
const STAFF_ROLES = ['super_admin', 'admin', 'moderator'];

function isSuperAdmin(user) {
  return Boolean(user && user.role_name === 'super_admin');
}

function isAdminRole(user) {
  return Boolean(user && ADMIN_ROLES.includes(user.role_name));
}

function isStaffRole(user) {
  return Boolean(user && STAFF_ROLES.includes(user.role_name));
}

function parseUtcMs(val) {
  if (!val) return 0;
  if (val instanceof Date) return val.getTime();
  const s = String(val).trim();
  const iso = s.includes('T')
    ? (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`)
    : `${s.replace(' ', 'T')}Z`;
  return new Date(iso).getTime();
}

async function attachUserToLocals(req, res, next) {
  res.locals.currentUser = null;
  res.locals.unreadNotifications = 0;
  res.locals.currentPath = req.path;
  res.locals.isAdminUser = false;
  res.locals.isSuperAdminUser = false;
  res.locals.isStaffUser = false;
  res.locals.flash = req.session && req.session.flash ? req.session.flash : null;
  if (req.session && req.session.flash) {
    delete req.session.flash;
  }

  try {
    if (req.session && req.session.userId) {
      const user = await db.queryOne(
        `SELECT u.id, u.full_name, u.email, u.phone, u.role_id, r.name AS role_name, r.display_name AS role_display_name,
                u.user_verification_status, u.is_email_verified, u.is_phone_verified, u.is_identity_verified,
                u.account_status, u.suspended_at, u.suspension_reason, u.suspension_expires_at,
                u.is_demo, up.preferred_language, up.recovery_count, up.trust_score
         FROM users u
         JOIN roles r ON u.role_id = r.id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE u.id = ? AND u.deleted_at IS NULL`,
        [req.session.userId]
      );

      // Auto-lift expired temporary suspension if expiry timestamp has passed
      if (user && user.account_status === 'suspended' && user.suspension_expires_at) {
        const expMs = parseUtcMs(user.suspension_expires_at);
        if (expMs > 0 && expMs <= Date.now()) {
          await db.execute(
            `UPDATE users
             SET account_status = 'active', suspended_at = NULL, suspended_by = NULL,
                 suspension_reason = NULL, suspension_expires_at = NULL
             WHERE id = ?`,
            [user.id]
          );
          user.account_status = 'active';
          user.suspended_at = null;
          user.suspension_reason = null;
          user.suspension_expires_at = null;
          await auditService.logAudit({
            actorId: null,
            action: 'system.user.suspension_expired',
            entityType: 'user',
            entityId: user.id,
            reason: 'Automatic reactivation upon suspension expiry'
          });
        }
      }

      const isDemoUser = user && (Number(user.is_demo) === 1 || String(user.email || '').toLowerCase().endsWith('@demo.lostfinder.local'));
      const demoBlockedInProd = (env.isProd || process.env.NODE_ENV === 'production') && isDemoUser;

      if (!user || user.account_status !== 'active' || !Number(user.is_email_verified) || demoBlockedInProd) {
        if (req.session) {
          delete req.session.userId;
        }
        req.user = null;
        return next();
      }

      req.user = user;
      res.locals.currentUser = user;
      res.locals.isSuperAdminUser = isSuperAdmin(user);
      res.locals.isAdminUser = isAdminRole(user);
      res.locals.isStaffUser = isStaffRole(user);
      res.locals.unreadNotifications = await notificationService.getUnreadCount(user.id);
    }
  } catch (err) {
    return next(err);
  }
  return next();
}

function setFlash(req, type, message) {
  if (req.session) {
    req.session.flash = { type, message };
  }
}

function requireAuth(req, res, next) {
  if (!req.user) {
    if (req.originalUrl.startsWith('/api/')) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const targetUrl = req.method === 'GET'
      ? sanitizeRedirectUrl(req.originalUrl, '/dashboard', { disallowAuthLoops: true })
      : '/dashboard';
    const returnTo = encodeURIComponent(targetUrl);
    setFlash(req, 'warning', 'Please log in to continue.');
    if (req.session && typeof req.session.save === 'function') {
      return req.session.save(() => res.redirect(`/auth/login?next=${returnTo}`));
    }
    return res.redirect(`/auth/login?next=${returnTo}`);
  }
  return next();
}

function requireGuest(req, res, next) {
  if (req.user) {
    return res.redirect(isStaffRole(req.user) ? '/admin' : '/dashboard');
  }
  return next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(401).json({ error: 'Authentication required.' });
      }
      return res.redirect('/auth/login');
    }
    if (!allowedRoles.includes(req.user.role_name)) {
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(403).json({ error: 'Forbidden: insufficient permissions.' });
      }
      return res.status(403).render('pages/error', {
        title: 'Access Denied',
        statusCode: 403,
        message: 'You do not have permission to access this resource.'
      });
    }
    return next();
  };
}

const requireSuperAdmin = requireRole('super_admin');
const requireAdmin = requireRole('super_admin', 'admin');
const requireStaff = requireRole('super_admin', 'admin', 'moderator');

module.exports = {
  ADMIN_ROLES,
  STAFF_ROLES,
  isSuperAdmin,
  isAdminRole,
  isStaffRole,
  attachUserToLocals,
  setFlash,
  requireAuth,
  requireGuest,
  requireRole,
  requireSuperAdmin,
  requireAdmin,
  requireStaff
};
