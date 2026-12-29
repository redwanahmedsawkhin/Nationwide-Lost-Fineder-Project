'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const env = require('./config/environment');
const sessionMiddleware = require('./config/session');
const { attachCsrfToken, verifyCsrf } = require('./middleware/csrf');
const { attachUserToLocals } = require('./middleware/auth');
const { attachI18n, translate } = require('./config/i18n');
const { notFoundHandler, globalErrorHandler } = require('./middleware/errorHandler');

const indexRoutes = require('./routes/index');
const authRoutes = require('./routes/authRoutes');
const reportRoutes = require('./routes/reportRoutes');
const matchClaimRoutes = require('./routes/matchClaimRoutes');
const chatRoutes = require('./routes/chatRoutes');
const adminRoutes = require('./routes/adminRoutes');
const apiRoutes = require('./routes/apiRoutes');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  if (env.trustProxy !== false) {
    app.set('trust proxy', env.trustProxy);
  }
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  // Security Headers & Content Security Policy (HSTS enabled only in production HTTPS)
  app.use(
    helmet({
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      hsts: env.isProd ? { maxAge: 31536000, includeSubDomains: true, preload: false } : false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: [
            "'self'",
            'https://cdn.jsdelivr.net',
            'https://unpkg.com'
          ],
          styleSrc: [
            "'self'",
            "'unsafe-inline'",
            'https://cdn.jsdelivr.net',
            'https://unpkg.com',
            'https://fonts.googleapis.com'
          ],
          fontSrc: [
            "'self'",
            'https://cdn.jsdelivr.net',
            'https://fonts.gstatic.com'
          ],
          imgSrc: [
            "'self'",
            'data:',
            'blob:',
            'https://*.tile.openstreetmap.org',
            'https://unpkg.com',
            'https://cdn.jsdelivr.net'
          ],
          connectSrc: ["'self'", 'ws:', 'wss:', 'https://cdn.jsdelivr.net', 'https://unpkg.com']
        }
      },
      crossOriginEmbedderPolicy: false
    })
  );

  // Static public assets ONLY (private files are stored outside src/public in storage/private)
  const publicStaticDir = path.join(__dirname, 'public');
  app.use(express.static(publicStaticDir, { maxAge: env.isProd ? '1h' : 0 }));

  // In serverless environments (Vercel /tmp), also serve newly uploaded public photos from the writable upload dir
  const defaultPublicUploadsDir = path.resolve(publicStaticDir, 'uploads', 'public');
  if (path.resolve(env.uploads.publicDir) !== defaultPublicUploadsDir) {
    app.use('/uploads/public', express.static(env.uploads.publicDir, { maxAge: 0 }));
  }

  // Fallback for favicon requests if static files are ever absent (prevents hitting DB/session middleware)
  app.get(['/favicon.ico', '/favicon.png'], (_req, res) => res.status(204).end());

  // Health checks BEFORE session/DB-dependent middleware so /health & /api/health always respond cleanly
  const healthHandler = async (_req, res) => {
    const db = require('./config/database');
    const health = await db.checkHealth();
    const statusCode = health.connected ? 200 : 503;
    return res.status(statusCode).json({
      status: health.connected ? 'ok' : 'degraded',
      service: 'lostfinder-bangladesh',
      runtime: env.isVercel ? 'vercel-serverless' : (env.isServerless ? 'serverless' : 'node-server'),
      database: {
        connected: health.connected,
        engine: health.engine,
        latencyMs: health.latencyMs
      },
      timestamp: new Date().toISOString()
    });
  };
  app.get('/api/health', healthHandler);
  app.get('/health', healthHandler);

  // Safe default template locals before session middleware so error pages never fail if session/DB errors occur
  app.use((req, res, next) => {
    res.locals.currentUser = null;
    res.locals.unreadNotifications = 0;
    res.locals.currentPath = req.path;
    res.locals.isAdminUser = false;
    res.locals.isSuperAdminUser = false;
    res.locals.isStaffUser = false;
    res.locals.flash = null;
    res.locals.csrfToken = '';
    res.locals.lang = 'en';
    res.locals.t = (key, fallback) => translate('en', key, fallback);
    res.locals.isDemoMode = env.isDemoModeEnabled();
    res.locals.realtimeEnabled = !env.isServerless;
    return next();
  });

  // Body parsing
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(express.json({ limit: '1mb' }));

  // Sessions
  app.use(sessionMiddleware);

  // CSRF token generation for all requests
  app.use(attachCsrfToken);

  // Attach authenticated user, i18n language dictionary, and unread notification count to views
  app.use(attachUserToLocals);
  app.use(attachI18n);
  app.use((_req, res, next) => {
    res.locals.isDemoMode = env.isDemoModeEnabled();
    return next();
  });

  // Global CSRF verification for non-multipart mutating requests.
  // Multipart routes verify CSRF explicitly immediately after Multer parses the form fields.
  app.use((req, res, next) => {
    const contentType = req.headers['content-type'] || '';
    if (contentType.startsWith('multipart/form-data')) {
      return next();
    }
    return verifyCsrf(req, res, next);
  });

  // View helpers
  app.locals.appName = env.appName;
  app.locals.isProd = env.isProd;
  app.locals.realtimeEnabled = !env.isServerless;
  app.locals.formatDate = (val) => {
    if (!val) return '—';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val).slice(0, 10);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  app.locals.formatDateTime = (val) => {
    if (!val) return '—';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return String(val);
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  app.locals.statusBadgeClass = (status) => {
    const map = {
      draft: 'bg-secondary',
      pending_review: 'bg-warning text-dark',
      pending: 'bg-warning text-dark',
      published: 'bg-primary',
      matched: 'bg-info text-dark',
      under_verification: 'bg-warning text-dark',
      under_review: 'bg-info text-dark',
      more_info_required: 'bg-warning text-dark',
      approved: 'bg-success',
      accepted: 'bg-success',
      recovered: 'bg-success',
      completed: 'bg-success',
      verified: 'bg-success',
      active: 'bg-success',
      closed: 'bg-secondary',
      cancelled: 'bg-secondary',
      rejected: 'bg-danger',
      disputed: 'bg-danger',
      suspended: 'bg-danger',
      open: 'bg-warning text-dark',
      partially_confirmed: 'bg-info text-dark'
    };
    return map[status] || 'bg-secondary';
  };
  app.locals.humanClaimType = (claimType) => {
    const map = {
      FOUND_BY_CLAIMANT: 'Found by Claimant',
      OWNER_CLAIM: 'Owner Claim',
      FOUND_REPORT_CLAIM: 'Found Report Claim'
    };
    return map[claimType] || 'Ownership Claim';
  };
  app.locals.humanStatus = (status) =>
    String(status || '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());

  // Mount routes
  app.use('/', indexRoutes);
  app.use('/auth', authRoutes);
  app.use('/', reportRoutes);
  app.use('/', matchClaimRoutes);
  app.use('/', chatRoutes);
  app.use('/admin', adminRoutes);
  app.use('/api/v1', apiRoutes);

  // Error handlers
  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}

module.exports = { createApp };
