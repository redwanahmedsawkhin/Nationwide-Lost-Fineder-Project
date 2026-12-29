'use strict';

const env = require('../config/environment');
const { cleanupUploadedFiles } = require('./upload');

function notFoundHandler(req, res) {
  if (req.originalUrl.startsWith('/api/')) {
    return res.status(404).json({ error: 'Requested API endpoint was not found.' });
  }
  return res.status(404).render('pages/error', {
    title: 'Page Not Found',
    statusCode: 404,
    message: 'The page or case record you are looking for does not exist or has been removed.'
  });
}

// eslint-disable-next-line no-unused-vars
function globalErrorHandler(err, req, res, next) {
  cleanupUploadedFiles(req);
  const statusCode = err.statusCode || (err.name === 'MulterError' ? 400 : 500);
  const safeMessage =
    statusCode < 500 || !env.isProd
      ? (err.message || 'An unexpected error occurred.')
      : 'An unexpected internal error occurred. Please try again later.';

  if (!env.isTest) {
    console.error(`[Error ${statusCode}] ${req.method} ${req.originalUrl}:`, err.message);
    if (!env.isProd && statusCode >= 500) {
      console.error(err.stack);
    }
  }

  if (req.originalUrl.startsWith('/api/')) {
    return res.status(statusCode).json({ error: safeMessage });
  }

  return res.status(statusCode).render('pages/error', {
    title: statusCode >= 500 ? 'Server Error' : 'Request Error',
    statusCode,
    message: safeMessage
  });
}

module.exports = {
  notFoundHandler,
  globalErrorHandler
};
