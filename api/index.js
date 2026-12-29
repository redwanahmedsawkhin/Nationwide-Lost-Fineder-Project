'use strict';

/**
 * Vercel Serverless Function Entry Point for LostFinder Bangladesh.
 *
 * - Lazily initializes configuration, Express app, and cloud MySQL pool once per cold start.
 * - Preserves strict production validation (never weakens secret or HTTPS requirements).
 * - Serves static favicons directly even if database/config is degraded.
 * - Never calls server.listen() or process.exit(1) inside a serverless request.
 * - Logs sanitized runtime diagnostics without ever exposing credentials or secrets.
 */
const fs = require('fs');
const path = require('path');

const PUBLIC_DIR = path.resolve(__dirname, '..', 'src', 'public');
const STATIC_FAVICONS = {
  '/favicon.ico': { file: path.join(PUBLIC_DIR, 'favicon.ico'), contentType: 'image/x-icon' },
  '/favicon.png': { file: path.join(PUBLIC_DIR, 'favicon.png'), contentType: 'image/png' }
};

let cachedApp = null;
let cachedEnv = null;
let cachedDb = null;
let appBootstrapPromise = null;
let migrationDone = false;
let migrationPromise = null;

function sanitizeStartupError(err) {
  const raw = String((err && err.message) || err || 'Application failed to initialize.');
  let safe = raw;
  const sensitiveEnvKeys = [
    'SESSION_SECRET',
    'DATA_ENCRYPTION_KEY',
    'DB_PASSWORD',
    'DATABASE_URL',
    'MYSQL_URL',
    'SMTP_PASS',
    'OPENAI_API_KEY',
    'SMS_API_KEY',
    'SMS_API_TOKEN',
    'SEED_ADMIN_PASSWORD'
  ];
  for (const key of sensitiveEnvKeys) {
    const val = process.env[key];
    if (val && String(val).length >= 4) {
      safe = safe.split(String(val)).join('[REDACTED]');
    }
  }
  return safe.slice(0, 600);
}

function tryServeFavicon(req, res) {
  const pathname = String((req && req.url) || '').split('?')[0];
  const entry = STATIC_FAVICONS[pathname];
  if (!entry) return false;

  res.setHeader('Cache-Control', 'public, max-age=86400');
  try {
    if (fs.existsSync(entry.file)) {
      const buf = fs.readFileSync(entry.file);
      res.statusCode = 200;
      res.setHeader('Content-Type', entry.contentType);
      res.setHeader('Content-Length', buf.length);
      res.end(req.method === 'HEAD' ? undefined : buf);
      return true;
    }
  } catch (_) {
    // Fall through to 204
  }
  res.statusCode = 204;
  res.end();
  return true;
}

async function getServerlessApp() {
  if (cachedApp) {
    return { app: cachedApp, env: cachedEnv, db: cachedDb };
  }
  if (appBootstrapPromise) {
    return appBootstrapPromise;
  }

  appBootstrapPromise = (async () => {
    // Strict environment validation runs here; throws if required production secrets/DB config are missing.
    const env = require('../src/config/environment');
    const db = require('../src/config/database');
    const { createApp } = require('../src/app');

    const app = createApp();
    cachedEnv = env;
    cachedDb = db;
    cachedApp = app;

    return { app, env, db };
  })();

  try {
    return await appBootstrapPromise;
  } finally {
    appBootstrapPromise = null;
  }
}

async function ensureOptionalMigrations(env) {
  if (!env || !env.db || !env.db.autoMigrate || migrationDone) return;
  if (migrationPromise) {
    await migrationPromise;
    return;
  }
  const { runMigrations } = require('../database/migrate');
  migrationPromise = runMigrations({
    silent: true,
    ensureDatabase: false,
    allowFallback: false
  })
    .then(() => {
      migrationDone = true;
    })
    .catch((err) => {
      console.error('[Vercel Bootstrap] Auto-migration failed:', sanitizeStartupError(err));
    })
    .finally(() => {
      migrationPromise = null;
    });
  await migrationPromise;
}

function sendBootstrapUnavailable(req, res, err) {
  const pathname = String((req && req.url) || '').split('?')[0];
  const safeReason = sanitizeStartupError(err);
  console.error(`[Vercel Bootstrap] Startup failed for ${req.method || 'GET'} ${pathname}:`, safeReason);

  const isJsonRoute =
    pathname.startsWith('/api/') ||
    pathname === '/health' ||
    String((req.headers && req.headers.accept) || '').includes('application/json');

  res.statusCode = 503;
  res.setHeader('Cache-Control', 'no-store');

  if (isJsonRoute) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        status: 'unavailable',
        service: 'lostfinder-bangladesh',
        error: 'Service is not ready. Verify required production environment variables and cloud MySQL connectivity in Vercel Runtime Logs.',
        timestamp: new Date().toISOString()
      })
    );
    return;
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Service Unavailable — LostFinder Bangladesh</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #1e293b; margin: 0; padding: 2rem; }
    .card { max-width: 560px; margin: 4rem auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 2rem; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06); }
    h1 { margin: 0 0 0.75rem; font-size: 1.35rem; color: #163A5F; }
    p { margin: 0 0 0.75rem; line-height: 1.55; color: #475569; }
    code { background: #f1f5f9; padding: 0.15rem 0.4rem; border-radius: 4px; font-size: 0.9em; }
  </style>
</head>
<body>
  <div class="card">
    <h1>503 — Service Temporarily Unavailable</h1>
    <p>LostFinder Bangladesh could not complete serverless startup.</p>
    <p>Administrators: check Vercel Runtime Logs and verify that required production environment variables (<code>SESSION_SECRET</code>, <code>DATA_ENCRYPTION_KEY</code>, <code>APP_URL</code>, and cloud MySQL <code>DB_*</code> / <code>DATABASE_URL</code>) are configured.</p>
  </div>
</body>
</html>`);
}

module.exports = async function handler(req, res) {
  // Fast-path favicons without touching session store or database
  if ((req.method === 'GET' || req.method === 'HEAD') && tryServeFavicon(req, res)) {
    return;
  }

  let runtime;
  try {
    runtime = await getServerlessApp();
  } catch (err) {
    sendBootstrapUnavailable(req, res, err);
    return;
  }

  // Optional one-time cold-start migrations when DB_AUTO_MIGRATE=true
  if (runtime.env.db.autoMigrate && !migrationDone) {
    await ensureOptionalMigrations(runtime.env);
  }

  return runtime.app(req, res);
};
