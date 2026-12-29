'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const env = require('../config/environment');

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_EVIDENCE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf'
};

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Verifies real file magic bytes to defeat MIME spoofing.
 */
function hasValidMagicBytes(filePath, mimeType) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);

    if (mimeType === 'image/jpeg') {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (mimeType === 'image/png') {
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    }
    if (mimeType === 'image/webp') {
      return buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
    }
    if (mimeType === 'application/pdf') {
      return buf.slice(0, 4).toString('ascii') === '%PDF';
    }
    return false;
  } catch (_) {
    return false;
  }
}

function createDiskStorage(targetDir) {
  // NEVER call fs.mkdirSync() synchronously at module import time:
  // Vercel Serverless Functions run on a read-only deployment root (/var/task).
  // Directories are created lazily on actual file upload inside Multer's destination callback.
  return multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        ensureDir(targetDir);
        cb(null, targetDir);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, file, cb) => {
      const ext = MIME_TO_EXT[file.mimetype] || '.bin';
      const safeName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
      cb(null, safeName);
    }
  });
}

const publicImageUpload = multer({
  storage: createDiskStorage(env.uploads.publicDir),
  limits: {
    fileSize: env.uploads.maxFileSizeBytes,
    files: env.uploads.maxFilesPerReport
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      return cb(new Error('Only JPG, PNG, and WebP images are permitted.'));
    }
    return cb(null, true);
  }
});

// Found reports can upload BOTH public item photos AND private/sensitive verification photos
const foundReportUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, file, cb) => {
      try {
        const dir = file.fieldname === 'private_images' ? env.uploads.privateDir : env.uploads.publicDir;
        ensureDir(dir);
        cb(null, dir);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, file, cb) => {
      const ext = MIME_TO_EXT[file.mimetype] || '.bin';
      cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
    }
  }),
  limits: {
    fileSize: env.uploads.maxFileSizeBytes,
    files: env.uploads.maxFilesPerReport * 2
  },
  fileFilter: (_req, file, cb) => {
    const allowed = file.fieldname === 'private_images' ? ALLOWED_EVIDENCE_MIMES : ALLOWED_IMAGE_MIMES;
    if (!allowed.has(file.mimetype)) {
      return cb(new Error('Unsupported file format. Only JPG, PNG, WebP (and PDF for private files) are allowed.'));
    }
    return cb(null, true);
  }
});

const privateImageUpload = multer({
  storage: createDiskStorage(env.uploads.privateDir),
  limits: {
    fileSize: env.uploads.maxFileSizeBytes,
    files: 1
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      return cb(new Error('Only JPG, PNG, and WebP images are permitted for item photos.'));
    }
    return cb(null, true);
  }
});

const privateEvidenceUpload = multer({
  storage: createDiskStorage(env.uploads.privateDir),
  limits: {
    fileSize: env.uploads.maxFileSizeBytes,
    files: 5
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_EVIDENCE_MIMES.has(file.mimetype)) {
      return cb(new Error('Only JPG, PNG, WebP images and PDF receipts are permitted as ownership evidence.'));
    }
    return cb(null, true);
  }
});

function collectRequestFiles(req) {
  const allFiles = [];
  if (!req) return allFiles;
  if (Array.isArray(req.files)) {
    allFiles.push(...req.files);
  } else if (req.files && typeof req.files === 'object') {
    for (const list of Object.values(req.files)) {
      if (Array.isArray(list)) allFiles.push(...list);
    }
  } else if (req.file) {
    allFiles.push(req.file);
  }
  return allFiles;
}

/**
 * Safely deletes ONLY newly uploaded Multer files from the current request
 * when CSRF, validation, authorization, or DB writes fail (BUG-04).
 * Never touches files outside configured upload directories or existing saved files.
 */
function cleanupUploadedFiles(req) {
  const files = collectRequestFiles(req);
  if (files.length === 0) return 0;

  const allowedRoots = [
    path.resolve(env.uploads.publicDir),
    path.resolve(env.uploads.privateDir)
  ];

  let removed = 0;
  for (const file of files) {
    if (!file || !file.path) continue;
    const resolved = path.resolve(file.path);
    const inAllowedRoot = allowedRoots.some((root) => resolved.startsWith(root + path.sep));
    if (!inAllowedRoot) continue;
    try {
      if (fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
        removed += 1;
      }
    } catch (_) {
      // Ignore already-removed files
    }
  }
  return removed;
}

/**
 * Post-upload middleware that verifies magic bytes and removes any spoofed files immediately.
 */
function verifyUploadedFiles(req, res, next) {
  const allFiles = collectRequestFiles(req);

  for (const file of allFiles) {
    if (!hasValidMagicBytes(file.path, file.mimetype)) {
      // Clean up all newly uploaded files in this request
      cleanupUploadedFiles(req);
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(400).json({ error: `File "${file.originalname}" failed content signature verification.` });
      }
      return res.status(400).render('pages/error', {
        title: 'Invalid File Upload',
        statusCode: 400,
        message: `Uploaded file "${file.originalname}" does not match its declared file type and was rejected for security.`
      });
    }
  }
  return next();
}

function sanitizeFilenameForPath(filename) {
  // Prevent path traversal: allow only basename with safe characters
  const base = path.basename(String(filename || ''));
  if (!/^[a-zA-Z0-9._-]+$/.test(base)) {
    return null;
  }
  return base;
}

module.exports = {
  publicImageUpload,
  foundReportUpload,
  privateImageUpload,
  privateEvidenceUpload,
  verifyUploadedFiles,
  cleanupUploadedFiles,
  hasValidMagicBytes,
  sanitizeFilenameForPath
};
