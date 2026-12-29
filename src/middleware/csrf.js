'use strict';

const crypto = require('crypto');
const { cleanupUploadedFiles } = require('./upload');

function ensureCsrfToken(req) {
  if (!req.session) return '';
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
}

function tokensMatch(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function attachCsrfToken(req, res, next) {
  res.locals.csrfToken = ensureCsrfToken(req);
  next();
}

function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  const sessionToken = req.session && req.session.csrfToken;
  const supplied =
    (req.body && req.body._csrf) ||
    req.get('X-CSRF-Token') ||
    req.get('X-XSRF-Token') ||
    (req.query && req.query._csrf);

  if (!tokensMatch(sessionToken, supplied)) {
    // Clean up any Multer-uploaded files from this rejected multipart request (BUG-04)
    cleanupUploadedFiles(req);
    if (req.originalUrl.startsWith('/api/') || req.accepts('json') === 'json') {
      return res.status(403).json({
        error: 'Invalid or missing CSRF security token. Please reload the page and try again.'
      });
    }
    return res.status(403).render('pages/error', {
      title: 'Security Verification Failed',
      statusCode: 403,
      message: 'Your form session token expired or was invalid. Please go back, refresh the page, and submit again.'
    });
  }
  return next();
}

module.exports = {
  ensureCsrfToken,
  attachCsrfToken,
  verifyCsrf
};
