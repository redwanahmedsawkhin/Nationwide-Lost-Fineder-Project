'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');
const { PROJECT_ROOT_DIR, ENV_FILE_PATH, loadRootEnv } = require('./smtp');

// Always load the project root .env explicitly before reading any config values
loadRootEnv();
const cwdEnvPath = path.resolve(process.cwd(), '.env');
if (cwdEnvPath !== ENV_FILE_PATH && fs.existsSync(cwdEnvPath)) {
  dotenv.config({ path: cwdEnvPath, override: false });
}

const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;

function parseTrustProxy(raw, isProd) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return isProd ? 1 : false;
  }
  const s = String(raw).trim().toLowerCase();
  if (s === 'false' || s === '0') return false;
  if (s === 'true') return true;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return raw.trim(); // e.g. 'loopback', 'uniquelocal'
}

function validateProductionConfig(cfg) {
  if (!cfg.isProd) return;

  const problems = [];

  if (!HEX_64_REGEX.test(cfg.session.secret)) {
    problems.push('SESSION_SECRET must be a fresh 64-character hexadecimal string in production.');
  }
  if (!HEX_64_REGEX.test(cfg.encryption.keyHex)) {
    problems.push('DATA_ENCRYPTION_KEY must be a fresh 64-character hexadecimal string in production.');
  }
  if (cfg.session.secret && cfg.encryption.keyHex && cfg.session.secret.toLowerCase() === cfg.encryption.keyHex.toLowerCase()) {
    problems.push('SESSION_SECRET and DATA_ENCRYPTION_KEY must be distinct values.');
  }
  if (cfg.db.client !== 'mysql') {
    problems.push('DB_CLIENT must be "mysql" in production (SQLite fallback is disallowed in production).');
  }
  if (!cfg.db.host || !cfg.db.database || !cfg.db.user || !cfg.db.password) {
    problems.push('DB_HOST, DB_NAME, DB_USER, and DB_PASSWORD must all be explicitly set in production.');
  }
  if (!String(cfg.appUrl || '').startsWith('https://')) {
    problems.push('APP_URL must start with "https://" in production.');
  }

  if (problems.length > 0) {
    throw new Error(`FATAL Production Configuration Error:\n - ${problems.join('\n - ')}`);
  }
}

function buildConfig(rawEnv = process.env) {
  const nodeEnv = rawEnv.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';

  const sessionSecret = rawEnv.SESSION_SECRET ||
    (isProd ? '' : crypto.createHash('sha256').update('dev-only-lostfinder-session').digest('hex'));

  const rawEncKey = rawEnv.DATA_ENCRYPTION_KEY ||
    (isProd ? '' : crypto.createHash('sha256').update('dev-only-lostfinder-encryption').digest('hex'));

  const rootDir = path.resolve(__dirname, '..', '..');
  const trustProxy = parseTrustProxy(rawEnv.TRUST_PROXY, isProd);

  const cfg = {
    nodeEnv,
    isProd,
    isTest,
    demoMode: !isProd && (rawEnv.DEMO_MODE === undefined ? true : String(rawEnv.DEMO_MODE).trim().toLowerCase() === 'true'),
    trustProxy,
    appName: rawEnv.APP_NAME || 'LostFinder Bangladesh',
    appUrl: rawEnv.APP_URL || `http://localhost:${rawEnv.PORT || 3000}`,
    port: parseInt(rawEnv.PORT || '3000', 10),
    rootDir,
    session: {
      secret: sessionSecret,
      cookieMaxAgeMs: 1000 * 60 * 60 * 24 * 7, // 7 days
      name: 'lf_bd_sid',
      cookieSecure: rawEnv.COOKIE_SECURE ? rawEnv.COOKIE_SECURE === 'true' : isProd,
      cookieSameSite: rawEnv.COOKIE_SAMESITE || 'lax'
    },
    encryption: {
      keyHex: rawEncKey
    },
    db: {
      client: (rawEnv.DB_CLIENT || 'mysql').toLowerCase(),
      autoFallback: !isProd && rawEnv.DB_AUTO_FALLBACK !== 'false',
      host: rawEnv.DB_HOST || '127.0.0.1',
      port: parseInt(rawEnv.DB_PORT || '3306', 10),
      database: rawEnv.DB_NAME || 'lostfinder_db',
      user: rawEnv.DB_USER || 'root',
      password: rawEnv.DB_PASSWORD || '',
      connectionLimit: parseInt(rawEnv.DB_CONNECTION_LIMIT || '10', 10),
      sqlitePath: rawEnv.SQLITE_DB_PATH
        ? path.resolve(rootDir, rawEnv.SQLITE_DB_PATH)
        : path.join(rootDir, 'storage', isTest ? 'lostfinder_test.sqlite' : 'lostfinder_dev.sqlite')
    },
    ai: {
      provider: (rawEnv.AI_PROVIDER || (rawEnv.OPENAI_API_KEY ? 'openai' : 'local')).toLowerCase(),
      apiKey: rawEnv.OPENAI_API_KEY || '',
      baseUrl: rawEnv.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      model: rawEnv.OPENAI_MODEL || 'gpt-4o-mini',
      timeoutMs: parseInt(rawEnv.AI_TIMEOUT_MS || '8000', 10)
    },
    mail: {
      host: String(rawEnv.SMTP_HOST || rawEnv.MAIL_HOST || '').trim(),
      port: parseInt(String(rawEnv.SMTP_PORT || rawEnv.MAIL_PORT || '587').trim(), 10) || 587,
      secure: String(rawEnv.SMTP_SECURE || rawEnv.MAIL_SECURE || '').trim().toLowerCase() === 'true',
      user: String(rawEnv.SMTP_USER || rawEnv.MAIL_USER || '').trim(),
      pass: String(rawEnv.SMTP_PASS || rawEnv.MAIL_PASS || '').trim(),
      from: String(rawEnv.MAIL_FROM || 'LostFinder Bangladesh <no-reply@lostfinder.bd>').trim()
    },
    otp: {
      provider: (rawEnv.OTP_PROVIDER || 'dev').toLowerCase(),
      smsApiUrl: rawEnv.SMS_API_URL || '',
      smsApiKey: rawEnv.SMS_API_KEY || '',
      smsApiToken: rawEnv.SMS_API_TOKEN || '',
      smsSid: rawEnv.SMS_SID || '',
      smsSenderId: rawEnv.SMS_SENDER_ID || '',
      timeoutMs: parseInt(rawEnv.SMS_TIMEOUT_MS || '8000', 10)
    },
    uploads: {
      maxFileSizeBytes: parseInt(rawEnv.MAX_FILE_SIZE_MB || '5', 10) * 1024 * 1024,
      maxFilesPerReport: parseInt(rawEnv.MAX_FILES_PER_REPORT || '5', 10),
      publicDir: path.join(rootDir, 'src', 'public', 'uploads', 'public'),
      privateDir: path.join(rootDir, 'storage', 'private')
    },
    // Admin credentials must come from environment variables only — never hardcoded in source
    seedAdmin: {
      email: rawEnv.SEED_ADMIN_EMAIL || '',
      password: rawEnv.SEED_ADMIN_PASSWORD || '',
      name: rawEnv.SEED_ADMIN_NAME || 'Platform Administrator'
    }
  };

  validateProductionConfig(cfg);
  return cfg;
}

const config = buildConfig(process.env);
config.buildConfig = buildConfig;
config.validateProductionConfig = validateProductionConfig;
config.isDemoModeEnabled = () => {
  // Demo mode is STRICTLY forbidden in production regardless of DEMO_MODE env variable
  if (config.isProd || process.env.NODE_ENV === 'production') return false;
  if (process.env.DEMO_MODE === undefined) return config.demoMode;
  return String(process.env.DEMO_MODE).trim().toLowerCase() === 'true';
};

module.exports = config;
