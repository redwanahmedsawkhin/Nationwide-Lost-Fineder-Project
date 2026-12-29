'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const env = require('../../src/config/environment');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

test('Vercel Config: rejects local AMPPS MySQL (127.0.0.1 / localhost) and supports DATABASE_URL + SSL + auto HTTPS APP_URL', () => {
  const hexA = crypto.randomBytes(32).toString('hex');
  const hexB = crypto.randomBytes(32).toString('hex');

  // Local AMPPS 127.0.0.1 must be rejected on Vercel
  assert.throws(() => {
    env.buildConfig({
      NODE_ENV: 'production',
      VERCEL: '1',
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'lostfinder-bd.vercel.app',
      SESSION_SECRET: hexA,
      DATA_ENCRYPTION_KEY: hexB,
      DB_CLIENT: 'mysql',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'lostfinder_db',
      DB_USER: 'root',
      DB_PASSWORD: 'strong_password'
    });
  }, /DB_HOST cannot be "127\.0\.0\.1" or "localhost" on Vercel/);

  // Cloud MySQL DATABASE_URL + automatic VERCEL_PROJECT_PRODUCTION_URL + tmpdir upload paths
  const cfg = env.buildConfig({
    NODE_ENV: 'production',
    VERCEL: '1',
    VERCEL_ENV: 'production',
    VERCEL_PROJECT_PRODUCTION_URL: 'lostfinder-bd.vercel.app',
    SESSION_SECRET: hexA,
    DATA_ENCRYPTION_KEY: hexB,
    DATABASE_URL: 'mysql://cloud_user:s3cret%21Pass@db.cloud-mysql.example.com:25060/lostfinder_prod?ssl=true'
  });

  assert.equal(cfg.isVercel, true);
  assert.equal(cfg.isServerless, true);
  assert.equal(cfg.appUrl, 'https://lostfinder-bd.vercel.app');
  assert.equal(cfg.trustProxy, 1);
  assert.equal(cfg.session.cookieSecure, true);
  assert.equal(cfg.demoMode, false);
  assert.equal(cfg.db.host, 'db.cloud-mysql.example.com');
  assert.equal(cfg.db.port, 25060);
  assert.equal(cfg.db.database, 'lostfinder_prod');
  assert.equal(cfg.db.user, 'cloud_user');
  assert.equal(cfg.db.password, 's3cret!Pass');
  assert.equal(cfg.db.ssl, true);
  assert.equal(cfg.db.connectionLimit, 3);
  assert.equal(cfg.db.autoFallback, false);
  assert.equal(cfg.uploads.isEphemeral, true);
  assert.ok(cfg.uploads.publicDir.startsWith(os.tmpdir()));
  assert.ok(cfg.uploads.privateDir.startsWith(os.tmpdir()));
});

test('Vercel Config: vercel.json and static favicons exist and are valid', () => {
  const vercelJsonPath = path.join(PROJECT_ROOT, 'vercel.json');
  assert.ok(fs.existsSync(vercelJsonPath), 'vercel.json must exist');
  const parsed = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8'));
  assert.equal(parsed.version, 2);
  assert.ok(Array.isArray(parsed.rewrites) && parsed.rewrites.length >= 1);
  assert.equal(parsed.rewrites[0].destination, '/api/index.js');
  assert.ok(parsed.functions && parsed.functions['api/index.js']);
  assert.match(parsed.functions['api/index.js'].includeFiles, /src\/views\/\*\*/);
  assert.match(parsed.functions['api/index.js'].includeFiles, /src\/public\/\*\*/);
  assert.match(parsed.functions['api/index.js'].excludeFiles, /onnxruntime-node/);

  assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'src', 'public', 'favicon.ico')));
  assert.ok(fs.existsSync(path.join(PROJECT_ROOT, 'src', 'public', 'favicon.png')));
});

test('Vercel Serverless Simulation: handles missing production env vars gracefully without crashing (exit 0)', () => {
  const script = `
    const http = require('http');
    const handler = require('./api/index.js');
    const server = http.createServer((req, res) => handler(req, res));
    server.listen(0, '127.0.0.1', async () => {
      const port = server.address().port;
      try {
        const ico = await fetch('http://127.0.0.1:' + port + '/favicon.ico');
        const png = await fetch('http://127.0.0.1:' + port + '/favicon.png');
        const headIco = await fetch('http://127.0.0.1:' + port + '/favicon.ico', { method: 'HEAD' });
        const health = await fetch('http://127.0.0.1:' + port + '/api/health');
        const healthJson = await health.json();
        const root = await fetch('http://127.0.0.1:' + port + '/');
        const rootText = await root.text();
        console.log(JSON.stringify({
          icoStatus: ico.status,
          icoType: ico.headers.get('content-type'),
          pngStatus: png.status,
          pngType: png.headers.get('content-type'),
          headIcoStatus: headIco.status,
          healthStatus: health.status,
          healthState: healthJson.status,
          rootStatus: root.status,
          rootHas503Title: rootText.includes('503')
        }));
      } finally {
        server.close(() => process.exit(0));
      }
    });
  `;

  const res = spawnSync(process.execPath, ['-e', script], {
    cwd: PROJECT_ROOT,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      NODE_ENV: 'production',
      VERCEL: '1',
      VERCEL_ENV: 'production'
    },
    encoding: 'utf8',
    timeout: 15000
  });

  assert.equal(res.status, 0, `Subprocess exited with ${res.status}: ${res.stderr}`);
  const out = JSON.parse(res.stdout.trim().split(/\r?\n/).pop());
  assert.equal(out.icoStatus, 200);
  assert.equal(out.icoType, 'image/x-icon');
  assert.equal(out.pngStatus, 200);
  assert.equal(out.pngType, 'image/png');
  assert.equal(out.headIcoStatus, 200);
  assert.equal(out.healthStatus, 503);
  assert.equal(out.healthState, 'unavailable');
  assert.equal(out.rootStatus, 503);
  assert.equal(out.rootHas503Title, true);
});

test('Vercel Serverless Simulation: boots Express with read-only project root (zero startup mkdirSync) and serves routes cleanly', () => {
  const hexA = crypto.randomBytes(32).toString('hex');
  const hexB = crypto.randomBytes(32).toString('hex');

  const script = `
    const fs = require('fs');
    const path = require('path');
    const http = require('http');

    // Simulate Vercel read-only /var/task filesystem: reject any mkdirSync inside project root!
    const projectRoot = path.resolve(process.cwd());
    const origMkdirSync = fs.mkdirSync;
    fs.mkdirSync = function patchedMkdirSync(target, opts) {
      const resolved = path.resolve(String(target));
      if (resolved === projectRoot || resolved.startsWith(projectRoot + path.sep)) {
        const err = new Error("EROFS: read-only file system, mkdir '" + resolved + "'");
        err.code = 'EROFS';
        throw err;
      }
      return origMkdirSync.call(this, target, opts);
    };

    const handler = require('./api/index.js');
    const server = http.createServer((req, res) => handler(req, res));
    server.listen(0, '127.0.0.1', async () => {
      const port = server.address().port;
      try {
        const ico = await fetch('http://127.0.0.1:' + port + '/favicon.ico');
        const png = await fetch('http://127.0.0.1:' + port + '/favicon.png');
        const css = await fetch('http://127.0.0.1:' + port + '/css/main.css');
        const how = await fetch('http://127.0.0.1:' + port + '/how-it-works');
        const howHtml = await how.text();
        const health = await fetch('http://127.0.0.1:' + port + '/api/health');
        const healthJson = await health.json();
        const root = await fetch('http://127.0.0.1:' + port + '/');
        const rootHtml = await root.text();

        console.log(JSON.stringify({
          icoStatus: ico.status,
          pngStatus: png.status,
          cssStatus: css.status,
          howStatus: how.status,
          howHasSocketScript: howHtml.includes('/socket.io/socket.io.js'),
          healthStatus: health.status,
          healthRuntime: healthJson.runtime,
          healthConnected: healthJson.database && healthJson.database.connected,
          rootStatus: root.status,
          rootRenderedCleanly: rootHtml.includes('LostFinder Bangladesh') && !rootHtml.includes('ReferenceError')
        }));
      } finally {
        server.close(() => process.exit(0));
      }
    });
  `;

  const res = spawnSync(process.execPath, ['-e', script], {
    cwd: PROJECT_ROOT,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      NODE_ENV: 'production',
      VERCEL: '1',
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'lostfinder-bd.vercel.app',
      SESSION_SECRET: hexA,
      DATA_ENCRYPTION_KEY: hexB,
      DB_CLIENT: 'mysql',
      DB_HOST: '192.0.2.1', // TEST-NET-1 non-routable IP to verify fast graceful DB unavailability handling
      DB_PORT: '3306',
      DB_NAME: 'lostfinder_prod',
      DB_USER: 'cloud_user',
      DB_PASSWORD: 'super_secret_cloud_password',
      DB_CONNECT_TIMEOUT_MS: '1500'
    },
    encoding: 'utf8',
    timeout: 25000
  });

  assert.equal(res.status, 0, `Subprocess exited with ${res.status}: ${res.stderr}`);
  // Verify secret password was NEVER logged to stderr!
  assert.ok(!res.stderr.includes('super_secret_cloud_password'), 'DB password must never appear in logs');
  const out = JSON.parse(res.stdout.trim().split(/\r?\n/).pop());
  assert.equal(out.icoStatus, 200);
  assert.equal(out.pngStatus, 200);
  assert.equal(out.cssStatus, 200);
  assert.equal(out.howStatus, 200);
  assert.equal(out.howHasSocketScript, false);
  assert.equal(out.healthStatus, 503);
  assert.equal(out.healthRuntime, 'vercel-serverless');
  assert.equal(out.healthConnected, false);
  assert.equal(out.rootStatus, 503);
  assert.equal(out.rootRenderedCleanly, true);
});
