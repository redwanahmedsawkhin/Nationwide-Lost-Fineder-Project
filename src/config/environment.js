'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');
const { PROJECT_ROOT_DIR, ENV_FILE_PATH, loadRootEnv } = require('./smtp');

// Always load the project root .env explicitly before reading any config values (skipped on Vercel)
if (process.env.VERCEL !== '1' && process.env.VERCEL !== 'true') {
  loadRootEnv();
  const cwdEnvPath = path.resolve(process.cwd(), '.env');
  if (cwdEnvPath !== ENV_FILE_PATH && fs.existsSync(cwdEnvPath)) {
    dotenv.config({ path: cwdEnvPath, override: false });
  }
}

const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;

function parseBoolEnv(raw, fallback = false) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const s = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'on', 'required', 'require'].includes(s)) return true;
  if (['false', '0', 'no', 'off', 'disabled', 'disable'].includes(s)) return false;
  return fallback;
}

function parseDatabaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!['mysql:', 'mysql2:'].includes(parsed.protocol)) {
      return null;
    }
    const dbName = parsed.pathname ? decodeURIComponent(parsed.pathname.replace(/^\/+/, '')) : '';
    const sslParam = parsed.searchParams.get('ssl') || parsed.searchParams.get('ssl-mode') || parsed.searchParams.get('sslmode') || '';
    let ssl = false;
    let sslRejectUnauthorized = true;
    if (sslParam) {
      const lower = sslParam.trim().toLowerCase();
      if (lower.startsWith('{')) {
        try {
          const obj = JSON.parse(sslParam);
          ssl = true;
          if (obj && obj.rejectUnauthorized === false) {
            sslRejectUnauthorized = false;
          }
        } catch (_) {
          ssl = true;
        }
      } else if (['true', '1', 'required', 'require', 'verify_ca', 'verify_identity'].includes(lower)) {
        ssl = true;
      }
    }
    return {
      host: parsed.hostname || '',
      port: parsed.port ? parseInt(parsed.port, 10) : 3306,
      database: dbName,
      user: parsed.username ? decodeURIComponent(parsed.username) : '',
      password: parsed.password ? decodeURIComponent(parsed.password) : '',
      ssl,
      sslRejectUnauthorized
    };
  } catch (_) {
    return null;
  }
}

function parseTrustProxy(raw, defaultTrust) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return defaultTrust ? 1 : false;
  }
  const s = String(raw).trim().toLowerCase();
  if (s === 'false' || s === '0') return false;
  if (s === 'true') return true;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return raw.trim(); // e.g. 'loopback', 'uniquelocal'
}

function resolveAppUrl(rawEnv, isVercel) {
  if (rawEnv.APP_URL && String(rawEnv.APP_URL).trim()) {
    return String(rawEnv.APP_URL).trim().replace(/\/+$/, '');
  }
  if (isVercel) {
    const vercelHost =
      (rawEnv.VERCEL_ENV === 'production' && rawEnv.VERCEL_PROJECT_PRODUCTION_URL) ||
      rawEnv.VERCEL_URL ||
      rawEnv.VERCEL_PROJECT_PRODUCTION_URL ||
      '';
    const cleanHost = String(vercelHost).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (cleanHost) {
      return `https://${cleanHost}`;
    }
    return '';
  }
  return `http://localhost:${rawEnv.PORT || 3000}`;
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
    problems.push('DB_HOST, DB_NAME, DB_USER, and DB_PASSWORD (or a valid DATABASE_URL / MYSQL_URL) must all be explicitly set in production.');
  }
  const lowerHost = String(cfg.db.host || '').trim().toLowerCase();
  if (cfg.isVercel && (lowerHost === '127.0.0.1' || lowerHost === 'localhost' || lowerHost === '::1')) {
    problems.push(
      'DB_HOST cannot be "127.0.0.1" or "localhost" on Vercel (local AMPPS MySQL is unreachable from Vercel Serverless). Configure a cloud MySQL host via DB_HOST or DATABASE_URL.'
    );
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
  const isVercel = rawEnv.VERCEL === '1' || rawEnv.VERCEL === 'true' || Boolean(rawEnv.VERCEL_ENV);
  const isServerless = isVercel || Boolean(rawEnv.AWS_LAMBDA_FUNCTION_NAME);

  const sessionSecret = rawEnv.SESSION_SECRET ||
    (isProd ? '' : crypto.createHash('sha256').update('dev-only-lostfinder-session').digest('hex'));

  const rawEncKey = rawEnv.DATA_ENCRYPTION_KEY ||
    (isProd ? '' : crypto.createHash('sha256').update('dev-only-lostfinder-encryption').digest('hex'));

  const rootDir = path.resolve(__dirname, '..', '..');
  const trustProxy = parseTrustProxy(rawEnv.TRUST_PROXY, isProd || isVercel);
  const appUrl = resolveAppUrl(rawEnv, isVercel);

  const parsedDbUrl = parseDatabaseUrl(rawEnv.DATABASE_URL || rawEnv.MYSQL_URL);
  const dbHost = String(rawEnv.DB_HOST || (parsedDbUrl && parsedDbUrl.host) || (isProd ? '' : '127.0.0.1')).trim();
  const dbPort = parseInt(String(rawEnv.DB_PORT || (parsedDbUrl && parsedDbUrl.port) || '3306'), 10) || 3306;
  const dbName = String(rawEnv.DB_NAME || (parsedDbUrl && parsedDbUrl.database) || (isProd ? '' : 'lostfinder_db')).trim();
  const dbUser = String(rawEnv.DB_USER || (parsedDbUrl && parsedDbUrl.user) || (isProd ? '' : 'root')).trim();
  const dbPassword =
    rawEnv.DB_PASSWORD !== undefined && String(rawEnv.DB_PASSWORD) !== ''
      ? String(rawEnv.DB_PASSWORD)
      : ((parsedDbUrl && parsedDbUrl.password) || '');

  const dbSsl =
    rawEnv.DB_SSL !== undefined && String(rawEnv.DB_SSL).trim() !== ''
      ? parseBoolEnv(rawEnv.DB_SSL, false)
      : Boolean(parsedDbUrl && parsedDbUrl.ssl);
  const dbSslRejectUnauthorized =
    rawEnv.DB_SSL_REJECT_UNAUTHORIZED !== undefined && String(rawEnv.DB_SSL_REJECT_UNAUTHORIZED).trim() !== ''
      ? parseBoolEnv(rawEnv.DB_SSL_REJECT_UNAUTHORIZED, true)
      : (parsedDbUrl ? parsedDbUrl.sslRejectUnauthorized : true);
  const dbSslCa = rawEnv.DB_SSL_CA ? String(rawEnv.DB_SSL_CA).replace(/\\n/g, '\n') : '';

  const defaultPoolLimit = isServerless ? 3 : 10;
  const dbConnectionLimit = Math.max(
    1,
    parseInt(String(rawEnv.DB_CONNECTION_LIMIT || defaultPoolLimit), 10) || defaultPoolLimit
  );
  const dbConnectTimeoutMs = Math.max(
    2000,
    parseInt(String(rawEnv.DB_CONNECT_TIMEOUT_MS || '10000'), 10) || 10000
  );

  // Serverless deployments (e.g. Vercel /var/task) have a read-only project root; only os.tmpdir() (/tmp) is writable.
  // Local development keeps the exact existing src/public/uploads/public and storage/private paths.
  const defaultPublicUploadDir = isServerless
    ? path.join(os.tmpdir(), 'lostfinder-uploads', 'public')
    : path.join(rootDir, 'src', 'public', 'uploads', 'public');
  const defaultPrivateUploadDir = isServerless
    ? path.join(os.tmpdir(), 'lostfinder-uploads', 'private')
    : path.join(rootDir, 'storage', 'private');

  const cfg = {
    nodeEnv,
    isProd,
    isTest,
    isVercel,
    isServerless,
    demoMode: !isProd && (rawEnv.DEMO_MODE === undefined ? true : String(rawEnv.DEMO_MODE).trim().toLowerCase() === 'true'),
    trustProxy,
    appName: rawEnv.APP_NAME || 'LostFinder Bangladesh',
    appUrl,
    port: parseInt(rawEnv.PORT || '3000', 10),
    rootDir,
    session: {
      secret: sessionSecret,
      cookieMaxAgeMs: 1000 * 60 * 60 * 24 * 7, // 7 days
      name: 'lf_bd_sid',
      cookieSecure: rawEnv.COOKIE_SECURE ? rawEnv.COOKIE_SECURE === 'true' : (isProd || isVercel),
      cookieSameSite: rawEnv.COOKIE_SAMESITE || 'lax'
    },
    encryption: {
      keyHex: rawEncKey
    },
    db: {
      client: (rawEnv.DB_CLIENT || 'mysql').toLowerCase(),
      autoFallback: !isProd && !isServerless && rawEnv.DB_AUTO_FALLBACK !== 'false',
      host: dbHost,
      port: dbPort,
      database: dbName,
      user: dbUser,
      password: dbPassword,
      ssl: dbSsl,
      sslRejectUnauthorized: dbSslRejectUnauthorized,
      sslCa: dbSslCa,
      connectionLimit: dbConnectionLimit,
      connectTimeoutMs: dbConnectTimeoutMs,
      autoMigrate: isServerless ? parseBoolEnv(rawEnv.DB_AUTO_MIGRATE, false) : true,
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
      publicDir: rawEnv.UPLOAD_PUBLIC_DIR ? path.resolve(rawEnv.UPLOAD_PUBLIC_DIR) : defaultPublicUploadDir,
      privateDir: rawEnv.UPLOAD_PRIVATE_DIR ? path.resolve(rawEnv.UPLOAD_PRIVATE_DIR) : defaultPrivateUploadDir,
      isEphemeral: isServerless && !rawEnv.UPLOAD_PUBLIC_DIR && !rawEnv.UPLOAD_PRIVATE_DIR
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
config.parseDatabaseUrl = parseDatabaseUrl;
config.isDemoModeEnabled = () => {
  // Demo mode is STRICTLY forbidden in production regardless of DEMO_MODE env variable
  if (config.isProd || process.env.NODE_ENV === 'production') return false;
  if (process.env.DEMO_MODE === undefined) return config.demoMode;
  return String(process.env.DEMO_MODE).trim().toLowerCase() === 'true';
};

module.exports = config;
