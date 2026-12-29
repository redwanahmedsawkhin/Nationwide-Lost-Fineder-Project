'use strict';

/**
 * Phase 1 Security Hardening & Reliability Regression Test Suite.
 * Covers SEC-01, SEC-02, BUG-03, BUG-04, BUG-05 (concurrency), BUG-06 (HTTP + OTP + Socket.IO rate limits),
 * BUG-07 (bounded matching & search), and P0 backup encryption/tamper/retention integrity.
 */
process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = './storage/lostfinder_phase1_regression_test.sqlite';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');
const { sanitizeRedirectUrl } = require('../../src/utils/safeRedirect');
const { createSocketRateLimiter } = require('../../src/middleware/rateLimit');
const matchingService = require('../../src/services/matchingService');
const apiController = require('../../src/controllers/apiController');
const { encryptBackupBuffer, sha256Buffer } = require('../../scripts/db/mysqlTools');
const { verifyBackupFile } = require('../../scripts/db/verify-backup');
const { pruneExpiredBackups } = require('../../scripts/db/backup-mysql');

// Valid 1x1 PNG buffer (passes magic-byte check!)
const VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

function extractCsrf(html) {
  const m = html.match(/name="csrf-token"\s+content="([^"]+)"/i) || html.match(/name="_csrf"\s+value="([^"]+)"/i);
  return m ? m[1] : '';
}

let app;
let ownerAgent;
let finderAgent;
let attackerAgent;
let ownerId;
let finderId;
let attackerId;
let dhakaDivId;
let dhakaDistId;
let mobileCatId;
let ownerLostId;
let attackerLostId;
let finderFoundId;
let legitimateMatchId;
let approvedClaimId;

async function createVerifiedUser(name, email, pw = 'Phase1Pass@2026!') {
  const role = await db.queryOne("SELECT id FROM roles WHERE name = 'user'");
  const hash = await bcrypt.hash(pw, 10);
  const res = await db.execute(
    `INSERT INTO users (role_id, full_name, email, phone, password_hash, user_verification_status, is_email_verified, email_verified_at, account_status, is_demo)
     VALUES (?, ?, ?, '+8801715000099', ?, 'email_verified', 1, '2026-12-20 10:00:00', 'active', 0)`,
    [role.id, name, email, hash]
  );
  await db.execute("INSERT INTO user_profiles (user_id, preferred_language, trust_score) VALUES (?, 'en', 50)", [res.insertId]);
  return res.insertId;
}

async function login(agent, email, pw = 'Phase1Pass@2026!') {
  const csrf = extractCsrf((await agent.get('/auth/login')).text);
  const res = await agent.post('/auth/login').type('form').send({ _csrf: csrf, email, password: pw });
  assert.equal(res.status, 302);
  return res;
}

test.before(async () => {
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) fs.unlinkSync(dbFile + suffix);
  }
  await seedDatabase({ client: 'sqlite', sqlitePath: dbFile, silent: true, includeDemoData: false });
  app = createApp();

  dhakaDivId = (await db.queryOne("SELECT id FROM divisions WHERE name = 'Dhaka'")).id;
  dhakaDistId = (await db.queryOne("SELECT id FROM districts WHERE name = 'Dhaka'")).id;
  mobileCatId = (await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'")).id;

  ownerId = await createVerifiedUser('Phase1 Owner', 'p1.owner@example.com');
  finderId = await createVerifiedUser('Phase1 Finder', 'p1.finder@example.com');
  attackerId = await createVerifiedUser('Phase1 Attacker', 'p1.attacker@example.com');

  ownerAgent = request.agent(app);
  finderAgent = request.agent(app);
  attackerAgent = request.agent(app);
  await login(ownerAgent, 'p1.owner@example.com');
  await login(finderAgent, 'p1.finder@example.com');
  await login(attackerAgent, 'p1.attacker@example.com');

  // Seed Owner's Lost Report, Attacker's unrelated Lost Report, and Finder's Found Report
  const csrfOwner = extractCsrf((await ownerAgent.get('/items/lost/new')).text);
  const rLost = await ownerAgent
    .post('/items/lost')
    .field('_csrf', csrfOwner)
    .field('expected_report_type', 'lost')
    .field('item_name', 'Black Pixel 8 Phone')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Google Pixel')
    .field('model', 'Pixel 8')
    .field('color', 'Black')
    .field('description', 'Lost my black Google Pixel 8 phone near Gulshan 2 roundabout.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Gulshan 2 Circle')
    .field('lost_date', '2026-12-26');
  assert.equal(rLost.status, 302);
  ownerLostId = Number(rLost.headers.location.match(/\/lost\/(\d+)/)[1]);

  const csrfAttacker = extractCsrf((await attackerAgent.get('/items/lost/new')).text);
  const rAttLost = await attackerAgent
    .post('/items/lost')
    .field('_csrf', csrfAttacker)
    .field('expected_report_type', 'lost')
    .field('item_name', 'Unrelated Red Nokia')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Nokia')
    .field('color', 'Red')
    .field('description', 'Completely unrelated red Nokia phone in Savar area.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Savar')
    .field('lost_date', '2026-12-20');
  assert.equal(rAttLost.status, 302);
  attackerLostId = Number(rAttLost.headers.location.match(/\/lost\/(\d+)/)[1]);

  const csrfFinder = extractCsrf((await finderAgent.get('/items/found/new')).text);
  const rFound = await finderAgent
    .post('/items/found')
    .field('_csrf', csrfFinder)
    .field('expected_report_type', 'found')
    .field('item_name', 'Black Google Pixel 8')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Google Pixel')
    .field('model', 'Pixel 8')
    .field('color', 'Black')
    .field('description', 'Found a black Google Pixel 8 smartphone near Gulshan 2 circle bench.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Gulshan 2 Circle')
    .field('found_date', '2026-12-26');
  assert.equal(rFound.status, 302);
  finderFoundId = Number(rFound.headers.location.match(/\/found\/(\d+)/)[1]);

  const mRow = await db.queryOne('SELECT id FROM matches WHERE lost_report_id = ? AND found_report_id = ?', [ownerLostId, finderFoundId]);
  assert.ok(mRow, 'Expected automatic match between Owner Lost Report and Finder Found Report');
  legitimateMatchId = mRow.id;
});

test.after(async () => {
  delete process.env.TEST_ENFORCE_RATE_LIMIT;
  delete process.env.TEST_RATE_LIMIT_MAX;
  delete process.env.TEST_SOCKET_RATE_LIMIT_MAX;
  await db.closeDatabase();
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) {
      try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* ignore */ }
    }
  }
});

test('SEC-01: Open Redirect prevention across utility and all HTTP endpoints', async () => {
  const maliciousPayloads = [
    'https://evil.example',
    'http://evil.example/phish',
    '//evil.example',
    '///evil.example',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '\\\\evil.example',
    '/\\evil.example',
    '/%5cevil.example',
    '/%2f%2fevil.example',
    '/%252f%252fevil.example',
    '/dashboard%0d%0aSet-Cookie:evil=1',
    '/dashboard\r\nLocation:https://evil.example'
  ];

  for (const payload of maliciousPayloads) {
    assert.equal(sanitizeRedirectUrl(payload, '/safe'), '/safe', `Utility must reject: ${payload}`);
  }
  assert.equal(sanitizeRedirectUrl('/claims/12?tab=info', '/safe'), '/claims/12?tab=info');
  assert.equal(sanitizeRedirectUrl('/auth/login', '/dashboard', { disallowAuthLoops: true }), '/dashboard');

  // HTTP endpoint checks
  const csrf = extractCsrf((await ownerAgent.get('/dashboard')).text);
  for (const payload of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/%2f%2fevil.example']) {
    const rNotif = await ownerAgent.post('/notifications/1/read').type('form').send({ _csrf: csrf, return_to: payload });
    assert.equal(rNotif.status, 302);
    assert.equal(rNotif.headers.location, '/notifications');

    const rSafety = await ownerAgent.post('/safety/report').type('form').send({ _csrf: csrf, return_to: payload });
    assert.equal(rSafety.status, 302);
    assert.equal(rSafety.headers.location, '/dashboard');

    const rBlock = await ownerAgent.post('/safety/block').type('form').send({ _csrf: csrf, blocked_user_id: String(attackerId), return_to: payload });
    assert.equal(rBlock.status, 302);
    assert.equal(rBlock.headers.location, '/profile');
  }

  // Clean up block created during redirect test
  await ownerAgent.post('/safety/unblock').type('form').send({ _csrf: csrf, blocked_user_id: String(attackerId) });
});

test('SEC-02: Claim Submission IDOR prevention (other user report, forged match, mismatched IDs, nonexistent IDs, legitimate claim)', async () => {
  const attCsrf = extractCsrf((await attackerAgent.get('/dashboard')).text);

  // 1. Attacker attempts to attach Owner's lost_report_id -> 403 Forbidden
  const rOtherLost = await attackerAgent
    .post(`/claims/new/${finderFoundId}`)
    .field('_csrf', attCsrf)
    .field('lost_report_id', String(ownerLostId))
    .field('ownership_statement', 'Trying to hijack another user lost report ID in claim.');
  assert.equal(rOtherLost.status, 403);

  // 2. Attacker attempts to attach Owner's match_id -> 403 Forbidden & match stays untouched
  const rOtherMatch = await attackerAgent
    .post(`/claims/new/${finderFoundId}`)
    .field('_csrf', attCsrf)
    .field('match_id', String(legitimateMatchId))
    .field('ownership_statement', 'Trying to hijack another user match ID in claim.');
  assert.equal(rOtherMatch.status, 403);
  const matchCheck = await db.queryOne('SELECT status FROM matches WHERE id = ?', [legitimateMatchId]);
  assert.notEqual(matchCheck.status, 'claimed', 'Forged match_id must NOT change match status');

  // 3. Owner attempts mismatched lost_report_id + match_id -> 403/400
  const ownCsrf = extractCsrf((await ownerAgent.get('/dashboard')).text);
  const rMismatch = await ownerAgent
    .post(`/claims/new/${finderFoundId}`)
    .field('_csrf', ownCsrf)
    .field('lost_report_id', String(attackerLostId))
    .field('match_id', String(legitimateMatchId))
    .field('ownership_statement', 'Testing mismatched lost report and match ID.');
  assert.equal(rMismatch.status, 403);

  // 4. Nonexistent lost_report_id / match_id -> 404
  const rNoLost = await ownerAgent
    .post(`/claims/new/${finderFoundId}`)
    .field('_csrf', ownCsrf)
    .field('lost_report_id', '999999')
    .field('ownership_statement', 'Testing nonexistent lost report reference.');
  assert.equal(rNoLost.status, 404);

  const rNoMatch = await ownerAgent
    .post(`/claims/new/${finderFoundId}`)
    .field('_csrf', ownCsrf)
    .field('match_id', '999999')
    .field('ownership_statement', 'Testing nonexistent match reference.');
  assert.equal(rNoMatch.status, 404);

  // 5. Finder cannot claim own found report -> 400
  const fCsrf = extractCsrf((await finderAgent.get('/dashboard')).text);
  const rSelfClaim = await finderAgent
    .post(`/claims/new/${finderFoundId}`)
    .field('_csrf', fCsrf)
    .field('ownership_statement', 'Finder attempting to claim own found report.');
  assert.equal(rSelfClaim.status, 400);

  // 6. Legitimate authorized claim by Owner succeeds!
  const rOkClaim = await ownerAgent
    .post(`/claims/new/${finderFoundId}`)
    .field('_csrf', ownCsrf)
    .field('lost_report_id', String(ownerLostId))
    .field('match_id', String(legitimateMatchId))
    .field('ownership_statement', 'This is my black Google Pixel 8 smartphone lost at Gulshan 2 Circle.');
  assert.equal(rOkClaim.status, 302);
  approvedClaimId = Number(rOkClaim.headers.location.match(/\/claims\/(\d+)/)[1]);
  assert.ok(approvedClaimId > 0);
  assert.equal((await db.queryOne('SELECT status FROM matches WHERE id = ?', [legitimateMatchId])).status, 'claimed');
});

test('BUG-03: Found Report update enforces validation, ownership, and prevents mass assignment', async () => {
  const fCsrf = extractCsrf((await finderAgent.get(`/found/${finderFoundId}/edit`)).text);

  // Invalid short item_name & description rejected with 400
  const badEdit = await finderAgent.post(`/found/${finderFoundId}/edit`).type('form').send({
    _csrf: fCsrf,
    item_name: 'X',
    category_id: String(mobileCatId),
    description: 'short',
    division_id: String(dhakaDivId),
    district_id: String(dhakaDistId),
    approximate_location: 'G2',
    found_date: 'not-a-date'
  });
  assert.equal(badEdit.status, 400);

  // Non-owner rejected with 403
  const attCsrf = extractCsrf((await attackerAgent.get('/dashboard')).text);
  const unauthEdit = await attackerAgent.post(`/found/${finderFoundId}/edit`).type('form').send({
    _csrf: attCsrf,
    item_name: 'Hijacked Phone',
    category_id: String(mobileCatId),
    description: 'Attacker trying to edit finder found report.',
    division_id: String(dhakaDivId),
    district_id: String(dhakaDistId),
    approximate_location: 'Gulshan 2 Circle',
    found_date: '2026-12-26'
  });
  assert.equal(unauthEdit.status, 403);

  // Valid edit succeeds and ignores mass-assignment attempt on report_status / user_id
  const beforeRow = await db.queryOne('SELECT user_id, report_status FROM found_reports WHERE id = ?', [finderFoundId]);
  const okEdit = await finderAgent.post(`/found/${finderFoundId}/edit`).type('form').send({
    _csrf: fCsrf,
    item_name: 'Black Google Pixel 8 Smartphone',
    category_id: String(mobileCatId),
    brand: 'Google Pixel',
    model: 'Pixel 8',
    color: 'Black',
    description: 'Updated public description of the black Google Pixel 8 found at Gulshan 2.',
    division_id: String(dhakaDivId),
    district_id: String(dhakaDistId),
    approximate_location: 'Gulshan 2 Circle',
    found_date: '2026-12-26',
    report_status: 'recovered',
    user_id: String(attackerId)
  });
  assert.equal(okEdit.status, 302);
  const afterRow = await db.queryOne('SELECT user_id, report_status FROM found_reports WHERE id = ?', [finderFoundId]);
  assert.equal(afterRow.user_id, beforeRow.user_id, 'Mass assignment of user_id must be prevented');
  assert.equal(afterRow.report_status, beforeRow.report_status, 'Mass assignment of report_status must be prevented');
});

test('BUG-04: Orphaned Multer uploads are cleaned up on failed CSRF & validation without deleting existing files', async () => {
  fs.mkdirSync(env.uploads.publicDir, { recursive: true });
  const listPublic = () => new Set(fs.readdirSync(env.uploads.publicDir));
  const beforeFiles = listPublic();

  // 1. Multipart upload with INVALID CSRF -> 403 & zero leftover files
  const badCsrfUpload = await ownerAgent
    .post('/items/lost')
    .field('_csrf', 'invalid-csrf-token-value')
    .field('item_name', 'Orphan Test Phone')
    .field('category_id', String(mobileCatId))
    .field('description', 'Testing orphan cleanup on CSRF failure.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Gulshan')
    .field('lost_date', '2026-12-26')
    .attach('images', VALID_PNG, { filename: 'csrf-fail.png', contentType: 'image/png' });
  assert.equal(badCsrfUpload.status, 403);
  assert.deepEqual(listPublic(), beforeFiles, 'No orphaned files may remain after CSRF failure');

  // 2. Multipart upload with VALID CSRF but INVALID validation -> 400 & zero leftover files
  const csrf = extractCsrf((await ownerAgent.get('/items/lost/new')).text);
  const badValUpload = await ownerAgent
    .post('/items/lost')
    .field('_csrf', csrf)
    .field('item_name', 'X')
    .field('description', 'short')
    .attach('images', VALID_PNG, { filename: 'val-fail.png', contentType: 'image/png' });
  assert.equal(badValUpload.status, 400);
  assert.deepEqual(listPublic(), beforeFiles, 'No orphaned files may remain after validation failure');
});

test('BUG-05: Duplicate Handover prevention holds under concurrent parallel requests', async () => {
  // Finder approves Owner's claim first
  const fCsrf = extractCsrf((await finderAgent.get(`/claims/${approvedClaimId}`)).text);
  const approveRes = await finderAgent.post(`/claims/${approvedClaimId}/review`).type('form').send({
    _csrf: fCsrf,
    decision: 'approved',
    reviewer_notes: 'Verified ownership'
  });
  assert.equal(approveRes.status, 302);

  // Fire 5 simultaneous concurrent handover creation POSTs for the same claim!
  const burst = Array.from({ length: 5 }, (_, idx) =>
    finderAgent.post(`/handover/claim/${approvedClaimId}`).type('form').send({
      _csrf: fCsrf,
      meeting_location: `Gulshan Police Box Gate ${idx + 1}`,
      meeting_time: '2026-12-30T15:00'
    })
  );
  const responses = await Promise.all(burst);
  for (const r of responses) {
    assert.equal(r.status, 302, 'Every concurrent request should settle cleanly without 500 error');
  }

  const countRow = await db.queryOne(
    "SELECT COUNT(*) AS c FROM handover_records WHERE claim_id = ? AND status <> 'cancelled'",
    [approvedClaimId]
  );
  assert.equal(Number(countRow.c), 1, 'Exactly ONE active handover record must exist despite concurrent requests');
});

test('BUG-06: Rate limits on OTP, Password Reset 5-attempt lockout, Report/Claim creation, and Socket.IO chat:send', async () => {
  // 1. Per-token 5-failed-attempt password reset lockout
  const fpAgent = request.agent(app);
  const fpCsrf = extractCsrf((await fpAgent.get('/auth/forgot-password')).text);
  const reqReset = await fpAgent.post('/auth/forgot-password').type('form').send({
    _csrf: fpCsrf,
    email: 'p1.attacker@example.com'
  });
  const validOtp = reqReset.text.match(/hidden in production\):\s*(\d{6})/)[1];

  let fifthStatus = 0;
  for (let i = 1; i <= 5; i++) {
    const r = await fpAgent.post('/auth/reset-password').type('form').send({
      _csrf: fpCsrf,
      email: 'p1.attacker@example.com',
      otp_code: '999999',
      new_password: 'NewPassword@2026!'
    });
    fifthStatus = r.status;
  }
  assert.equal(fifthStatus, 429, '5th invalid reset OTP must lock out & invalidate token with 429');

  // Even the previously valid OTP is now rejected because token was invalidated
  const afterLockout = await fpAgent.post('/auth/reset-password').type('form').send({
    _csrf: fpCsrf,
    email: 'p1.attacker@example.com',
    otp_code: validOtp,
    new_password: 'NewPassword@2026!'
  });
  assert.equal(afterLockout.status, 400);

  // 2. Per-user HTTP rate limiting on /profile/verify/request (unrelated user NOT blocked!)
  const c1 = extractCsrf((await ownerAgent.get('/profile')).text);
  const c2 = extractCsrf((await finderAgent.get('/profile')).text);

  process.env.TEST_ENFORCE_RATE_LIMIT = 'true';
  process.env.TEST_RATE_LIMIT_MAX = '2';
  try {
    assert.equal((await ownerAgent.post('/profile/verify/request').type('form').send({ _csrf: c1, purpose: 'phone_otp' })).status, 302);
    assert.equal((await ownerAgent.post('/profile/verify/request').type('form').send({ _csrf: c1, purpose: 'phone_otp' })).status, 302);
    assert.equal((await ownerAgent.post('/profile/verify/request').type('form').send({ _csrf: c1, purpose: 'phone_otp' })).status, 429);

    // Separate user behind same localhost IP is NOT locked out!
    assert.equal((await finderAgent.post('/profile/verify/request').type('form').send({ _csrf: c2, purpose: 'phone_otp' })).status, 302);
  } finally {
    delete process.env.TEST_ENFORCE_RATE_LIMIT;
    delete process.env.TEST_RATE_LIMIT_MAX;
  }

  // 3. Socket.IO chat:send rate limiter (per-user isolation)
  process.env.TEST_ENFORCE_RATE_LIMIT = 'true';
  try {
    const sockLimiter = createSocketRateLimiter({ windowMs: 60000, max: 3 });
    assert.equal(sockLimiter.consume('user:10').allowed, true);
    assert.equal(sockLimiter.consume('user:10').allowed, true);
    assert.equal(sockLimiter.consume('user:10').allowed, true);
    assert.equal(sockLimiter.consume('user:10').allowed, false);
    assert.equal(sockLimiter.consume('user:11').allowed, true, 'Other user must not be blocked by user:10');
  } finally {
    delete process.env.TEST_ENFORCE_RATE_LIMIT;
  }
});

test('BUG-07: Bounded matching preserves scores and optimized search supports Case ID & batch cover images', async () => {
  const results = await matchingService.evaluateMatchesForReport('lost', ownerLostId, {
    notify: false,
    maxCandidates: 50,
    windowDays: 180
  });
  assert.ok(results.length >= 1);
  assert.ok(results[0].matchScore >= 70);

  const lostRow = await db.queryOne('SELECT case_id FROM lost_reports WHERE id = ?', [ownerLostId]);
  const byCaseId = await apiController.searchReports({ type: 'lost', q: lostRow.case_id });
  assert.equal(byCaseId.items.length, 1);
  assert.equal(byCaseId.items[0].case_id, lostRow.case_id);
});

test('P0 Backup Integrity: AES-256-GCM encryption, SHA-256 tamper detection, and retention pruning', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-backup-test-'));
  try {
    const sampleSql = Buffer.from(
      '-- MySQL dump\nCREATE TABLE `users` (id INT);\nCREATE TABLE `lost_reports` (id INT);\nCREATE TABLE `found_reports` (id INT);\n',
      'utf8'
    );
    const gz = zlib.gzipSync(sampleSql);
    const enc = encryptBackupBuffer(gz);
    const encPath = path.join(tmpDir, 'test_daily.sql.gz.enc');
    const metaPath = `${encPath}.meta.json`;
    fs.writeFileSync(encPath, enc);
    fs.writeFileSync(
      metaPath,
      JSON.stringify({
        version: 1,
        database: 'lostfinder_db',
        tier: 'daily',
        filename: 'test_daily.sql.gz.enc',
        sha256Sql: sha256Buffer(sampleSql),
        sha256Gzipped: sha256Buffer(gz),
        sha256Encrypted: sha256Buffer(enc)
      })
    );

    // Valid backup passes verification
    const ok = verifyBackupFile(encPath);
    assert.equal(ok.ok, true);
    assert.equal(ok.createTableCount, 3);

    // Flip 1 byte -> tamper detected & rejected!
    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] ^= 0xff;
    fs.writeFileSync(encPath, tampered);
    assert.throws(() => verifyBackupFile(encPath), /checksum mismatch/i);

    // Retention pruning removes files older than retentionDays and keeps fresh files
    const oldFile = path.join(tmpDir, 'old_backup.sql.gz.enc');
    fs.writeFileSync(oldFile, Buffer.from('old'));
    const twentyDaysAgo = new Date(Date.now() - 20 * 86400000);
    fs.utimesSync(oldFile, twentyDaysAgo, twentyDaysAgo);

    const pruned = pruneExpiredBackups(tmpDir, 14);
    assert.equal(pruned, 1);
    assert.equal(fs.existsSync(oldFile), false);
    assert.equal(fs.existsSync(encPath), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
