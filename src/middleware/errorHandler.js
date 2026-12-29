'use strict';

const env = require('../config/environment');
const { sanitizeDbError } = require('../config/database');
const { translate } = require('../config/i18n');
const { cleanupUploadedFiles } = require('./upload');

const DB_UNAVAILABLE_CODES = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ECONNRESET',
  'PROTOCOL_CONNECTION_LOST',
  'ER_ACCESS_DENIED_ERROR',
  'ER_BAD_DB_ERROR',
  'ER_CON_COUNT_ERROR'
]);

function ensureErrorLocals(req, res) {
  if (res.locals.currentUser === undefined) res.locals.currentUser = null;
  if (res.locals.unreadNotifications === undefined) res.locals.unreadNotifications = 0;
  if (res.locals.currentPath === undefined) res.locals.currentPath = (req && req.path) || '/';
  if (res.locals.isAdminUser === undefined) res.locals.isAdminUser = false;
  if (res.locals.isSuperAdminUser === undefined) res.locals.isSuperAdminUser = false;
  if (res.locals.isStaffUser === undefined) res.locals.isStaffUser = false;
  if (res.locals.flash === undefined) res.locals.flash = null;
  if (res.locals.csrfToken === undefined) res.locals.csrfToken = '';
  if (res.locals.lang === undefined) res.locals.lang = 'en';
  if (typeof res.locals.t !== 'function') {
    res.locals.t = (key, fallback) => translate('en', key, fallback);
  }
  if (res.locals.realtimeEnabled === undefined) res.locals.realtimeEnabled = !env.isServerless;
}

function renderSafeError(req, res, { statusCode, title, message }) {
  ensureErrorLocals(req, res);
  return res.status(statusCode).render(
    'pages/error',
    { title, statusCode, message },
    (renderErr, html) => {
      if (renderErr) {
        if (!env.isTest) {
          console.error('[ErrorHandler] Fallback template render failed:', renderErr.message);
        }
        return res.status(statusCode).type('text/plain').send(`${statusCode} ${title}: ${message}`);
      }
      return res.status(statusCode).send(html);
    }
  );
}

function notFoundHandler(req, res) {
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(404).json({ error: 'Requested API endpoint was not found.' });
  }
  return renderSafeError(req, res, {
    title: 'Page Not Found',
    statusCode: 404,
    message: 'The page or case record you are looking for does not exist or has been removed.'
  });
}

// eslint-disable-next-line no-unused-vars
function globalErrorHandler(err, req, res, next) {
  cleanupUploadedFiles(req);

  const errCode = String((err && err.code) || '');
  const isDbUnavailable = DB_UNAVAILABLE_CODES.has(errCode);
  const statusCode =
    (err && err.statusCode) ||
    (err && err.name === 'MulterError' ? 400 : (isDbUnavailable ? 503 : 500));

  const safeLogMessage = sanitizeDbError(err);
  const safeMessage = isDbUnavailable
    ? 'The database service is temporarily unavailable. Please try again shortly.'
    : (statusCode < 500 || !env.isProd
        ? (safeLogMessage || 'An unexpected error occurred.')
        : 'An unexpected internal error occurred. Please try again later.');

  if (!env.isTest) {
    console.error(
      `[Error ${statusCode}${errCode ? ` ${errCode}` : ''}] ${req.method} ${req.originalUrl}:`,
      safeLogMessage
    );
    if (!env.isProd && statusCode >= 500 && err && err.stack) {
      console.error(err.stack);
    }
  }

  if (res.headersSent) {
    return next(err);
  }

  if (req.originalUrl.startsWith('/api/')) {
    return res.status(statusCode).json({ error: safeMessage });
  }

  return renderSafeError(req, res, {
    title: statusCode === 503 ? 'Service Temporarily Unavailable' : (statusCode >= 500 ? 'Server Error' : 'Request Error'),
    statusCode,
    message: safeMessage
  });
}

module.exports = {
  notFoundHandler,
  globalErrorHandler
};
