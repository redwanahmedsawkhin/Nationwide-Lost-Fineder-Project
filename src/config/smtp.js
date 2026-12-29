'use strict';

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const PROJECT_ROOT_DIR = path.resolve(__dirname, '..', '..');
const ENV_FILE_PATH = path.join(PROJECT_ROOT_DIR, '.env');

const SMTP_KEYS = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'MAIL_FROM',
  'MAIL_HOST',
  'MAIL_PORT',
  'MAIL_SECURE',
  'MAIL_USER',
  'MAIL_PASS'
];

/**
 * Loads the project-root .env file deterministically regardless of process.cwd().
 * Unlike default dotenv({ override: false }), this also replaces empty-string ("")
 * values in process.env when the .env file contains a non-empty value, and when
 * `forceReloadSmtp` is true, refreshes SMTP_* keys directly from disk.
 */
function loadRootEnv({ forceReloadSmtp = false } = {}) {
  // Never load local .env files inside Vercel Serverless runtime (use Vercel Project Environment Variables)
  if (process.env.VERCEL === '1' || process.env.VERCEL === 'true') {
    return { envFilePath: ENV_FILE_PATH, exists: false, loadedKeys: 0 };
  }
  const exists = fs.existsSync(ENV_FILE_PATH);
  if (!exists) {
    return { envFilePath: ENV_FILE_PATH, exists: false, loadedKeys: 0 };
  }

  let raw = fs.readFileSync(ENV_FILE_PATH, 'utf8');
  // Strip UTF-8 BOM if saved by Windows Notepad / editors
  if (raw.charCodeAt(0) === 0xFEFF) {
    raw = raw.slice(1);
  }

  const parsed = dotenv.parse(raw);
  let loadedKeys = 0;

  for (const [rawKey, rawVal] of Object.entries(parsed)) {
    const key = String(rawKey).trim();
    const val = String(rawVal || '').trim();
    const isSmtpKey = SMTP_KEYS.includes(key);
    // Keep automated test runs isolated from real external SMTP unless a test explicitly sets process.env.SMTP_*
    if (process.env.NODE_ENV === 'test' && isSmtpKey && !forceReloadSmtp) {
      continue;
    }
    const current = process.env[key];
    const currentIsEmpty = current === undefined || String(current).trim() === '';

    if (forceReloadSmtp && isSmtpKey) {
      process.env[key] = val;
      loadedKeys += 1;
    } else if (currentIsEmpty && val !== '') {
      process.env[key] = val;
      loadedKeys += 1;
    } else if (current === undefined) {
      process.env[key] = val;
      loadedKeys += 1;
    }
  }

  return { envFilePath: ENV_FILE_PATH, exists: true, loadedKeys };
}

// Execute immediately on module load before any email service initializes
loadRootEnv();

/**
 * Single centralized SMTP configuration reader used by:
 * - Admin SMTP diagnostics
 * - Admin SMTP connection test
 * - Admin test email
 * - Registration verification emails
 * - Resend verification emails
 */
function getSmtpConfig({ reloadEnv = false } = {}) {
  if (reloadEnv && process.env.NODE_ENV !== 'test') {
    loadRootEnv({ forceReloadSmtp: true });
  }

  const host = String(process.env.SMTP_HOST || process.env.MAIL_HOST || '').trim();
  const port = parseInt(String(process.env.SMTP_PORT || process.env.MAIL_PORT || '587').trim(), 10) || 587;
  const secureRaw = String(
    process.env.SMTP_SECURE !== undefined && String(process.env.SMTP_SECURE).trim() !== ''
      ? process.env.SMTP_SECURE
      : (process.env.MAIL_SECURE || 'false')
  ).trim().toLowerCase();
  const secure = secureRaw === 'true' || secureRaw === '1';
  const user = String(process.env.SMTP_USER || process.env.MAIL_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || process.env.MAIL_PASS || '').trim();
  const from = String(process.env.MAIL_FROM || 'LostFinder Bangladesh <no-reply@lostfinder.bd>').trim();

  const hostConfigured = Boolean(host);
  const userConfigured = Boolean(user);
  const passConfigured = Boolean(pass);
  const fullyConfigured = hostConfigured && userConfigured && passConfigured;
  const setCount = [hostConfigured, userConfigured, passConfigured].filter(Boolean).length;
  const partialConfig = setCount > 0 && setCount < 3;

  return {
    host,
    port,
    secure,
    user,
    pass,
    from,
    envFilePath: ENV_FILE_PATH,
    envFileExists: fs.existsSync(ENV_FILE_PATH),
    hostConfigured,
    userConfigured,
    passConfigured,
    fullyConfigured,
    partialConfig
  };
}

module.exports = {
  PROJECT_ROOT_DIR,
  ENV_FILE_PATH,
  loadRootEnv,
  getSmtpConfig
};
