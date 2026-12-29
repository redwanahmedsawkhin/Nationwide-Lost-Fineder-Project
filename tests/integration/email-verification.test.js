'use strict';

/**
 * Mandatory Email Verification & Production Demo Isolation Integration Test Suite.
 * Covers all 17 required verification, security, migration, and demo-separation test cases.
 */
process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = './storage/lostfinder_email_verify_test.sqlite';

const fs = require('fs');
const crypto = require('crypto');
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');

function extractCsrf(html) {
  const m = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
  if (m) return m[1];
  const i = html.match(/name="_csrf"\s+value="([^"]+)"/i);
  return i ? i[1] : '';
}

function extractVerifyUrl(html) {
  const m = html.match(/href="[^"]*(\/auth\/verify-email\?token=([0-9a-f]{64}))"/i);
  return m ? { path: m[1], token: m[2] } : null;
}

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

let app;
let realUserId;

test.before(async () => {
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) fs.unlinkSync(dbFile + suffix);
  }
  await seedDatabase({ client: 'sqlite', sqlitePath: dbFile, silent: true, includeDemoData: true });
  app = createApp();
});

test.after(async () => {
  delete process.env.TEST_ENFORCE_RATE_LIMIT;
  delete process.env.TEST_RATE_LIMIT_MAX;
  process.env.NODE_ENV = 'test';
  await db.closeDatabase();
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) {
      try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* ignore */ }
    }
  }
});

test('1-5. Registration validation, duplicate rejection, unverified start, and hashed token generation', async () => {
  const agent = request.agent(app);
  const regPage = await agent.get('/auth/register');
  assert.equal(regPage.status, 200);
  const csrf = extractCsrf(regPage.text);

  // 2. Invalid email format rejected
  const badEmail = await agent.post('/auth/register').type('form').send({
    _csrf: csrf,
    full_name: 'Invalid Email User',
    email: 'not-a-valid-email@',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(badEmail.status, 400);
  assert.match(badEmail.text, /valid email address/i);

  // 1. Valid registration succeeds and redirects to /auth/check-inbox (NOT /dashboard)
  const okReg = await agent.post('/auth/register').type('form').send({
    _csrf: csrf,
    full_name: 'Nabila Rahman',
    email: '  Nabila.Rahman@Example.COM  ',
    phone: '+8801715000011',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(okReg.status, 302);
  assert.equal(okReg.headers.location, '/auth/check-inbox');

  // 3. Duplicate email (different casing/whitespace) rejected after normalization
  const dupAgent = request.agent(app);
  const dupCsrf = extractCsrf((await dupAgent.get('/auth/register')).text);
  const dupRes = await dupAgent.post('/auth/register').type('form').send({
    _csrf: dupCsrf,
    full_name: 'Duplicate Nabila',
    email: 'nabila.rahman@example.com',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(dupRes.status, 409);

  // 4 & 5. Account starts unverified; token stored ONLY as SHA-256 hash; Check Inbox honestly states SMTP status
  const inbox = await agent.get('/auth/check-inbox');
  assert.equal(inbox.status, 200);
  assert.match(inbox.text, /Verify Your Email Address/i);
  assert.match(inbox.text, /no external email was sent/i);

  const verifyLink = extractVerifyUrl(inbox.text);
  assert.ok(verifyLink, 'Expected single-use verification link in local test mode');

  const row = await db.queryOne(
    `SELECT id, email, is_email_verified, email_verified_at, email_verification_token_hash, email_verification_expires_at, verification_attempts
     FROM users WHERE email = 'nabila.rahman@example.com'`
  );
  assert.ok(row);
  realUserId = row.id;
  assert.equal(Number(row.is_email_verified), 0);
  assert.equal(row.email_verified_at, null);
  assert.equal(row.email_verification_token_hash, sha256(verifyLink.token), 'DB must store SHA-256 hash, never plaintext token');
  assert.notEqual(row.email_verification_token_hash, verifyLink.token);
  assert.ok(row.email_verification_expires_at);
  assert.equal(Number(row.verification_attempts), 1);
});

test('10 & 14. Unverified login rejected & all protected routes blocked for unverified users', async () => {
  const agent = request.agent(app);

  // 10. Unverified login rejected with exact required message and Resend button
  const loginPage = await agent.get('/auth/login');
  const csrf = extractCsrf(loginPage.text);
  const blockedLogin = await agent.post('/auth/login').type('form').send({
    _csrf: csrf,
    email: 'nabila.rahman@example.com',
    password: 'Password@2026!'
  });
  assert.equal(blockedLogin.status, 403);
  assert.match(blockedLogin.text, /Please verify your email address before logging in\./);
  assert.match(blockedLogin.text, /\/auth\/resend-verification\?email=nabila\.rahman%40example\.com/);

  // 14. Protected routes all block unverified session / guest
  const protectedRoutes = [
    '/dashboard',
    '/items/lost/new',
    '/items/found/new',
    '/lost/new',
    '/found/new',
    '/claims',
    '/chat',
    '/notifications',
    '/profile',
    '/admin'
  ];
  for (const route of protectedRoutes) {
    const res = await agent.get(route);
    assert.equal(res.status, 302, `Expected unverified user to be redirected from ${route}`);
    assert.match(res.headers.location, /\/auth\/login/);
  }
});

test('6-9 & 11. Invalid, expired, valid, reused verification tokens & verified login success', async () => {
  const agent = request.agent(app);

  // 7. Invalid / malformed token rejected with non-enumerating 400
  const malformed = await agent.get('/auth/verify-email?token=not-valid');
  assert.equal(malformed.status, 400);
  assert.match(malformed.text, /invalid or has already been used/i);

  const randomToken = crypto.randomBytes(32).toString('hex');
  const unknown = await agent.get(`/auth/verify-email?token=${randomToken}`);
  assert.equal(unknown.status, 400);
  assert.match(unknown.text, /invalid or has already been used/i);

  // 8. Expired verification token rejected with 410
  const expiredRawToken = crypto.randomBytes(32).toString('hex');
  const pastUtc = new Date(Date.now() - 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  await db.execute(
    'UPDATE users SET email_verification_token_hash = ?, email_verification_expires_at = ? WHERE id = ?',
    [sha256(expiredRawToken), pastUtc, realUserId]
  );
  const expiredRes = await agent.get(`/auth/verify-email?token=${expiredRawToken}`);
  assert.equal(expiredRes.status, 410);
  assert.match(expiredRes.text, /Verification Link Expired/i);

  // 6. Valid fresh token succeeds and sets email_verified_at + clears token hash
  const validRawToken = crypto.randomBytes(32).toString('hex');
  const futureUtc = new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  await db.execute(
    'UPDATE users SET email_verification_token_hash = ?, email_verification_expires_at = ? WHERE id = ?',
    [sha256(validRawToken), futureUtc, realUserId]
  );
  const okVerify = await agent.get(`/auth/verify-email?token=${validRawToken}`);
  assert.equal(okVerify.status, 200);
  assert.match(okVerify.text, /Email Verification Successful/i);

  const verifiedRow = await db.queryOne(
    'SELECT is_email_verified, email_verified_at, email_verification_token_hash, user_verification_status FROM users WHERE id = ?',
    [realUserId]
  );
  assert.equal(Number(verifiedRow.is_email_verified), 1);
  assert.ok(verifiedRow.email_verified_at);
  assert.equal(verifiedRow.email_verification_token_hash, null);
  assert.equal(verifiedRow.user_verification_status, 'email_verified');

  // 9. Reuse of the same verification token is rejected
  const reuseRes = await agent.get(`/auth/verify-email?token=${validRawToken}`);
  assert.equal(reuseRes.status, 400);
  assert.match(reuseRes.text, /invalid or has already been used/i);

  // 11. Verified login succeeds
  const loginCsrf = extractCsrf((await agent.get('/auth/login')).text);
  const loginOk = await agent.post('/auth/login').type('form').send({
    _csrf: loginCsrf,
    email: 'nabila.rahman@example.com',
    password: 'Password@2026!'
  });
  assert.equal(loginOk.status, 302);
  assert.equal(loginOk.headers.location, '/dashboard');

  const dash = await agent.get('/dashboard');
  assert.equal(dash.status, 200);
  assert.match(dash.text, /Nabila Rahman/);
});

test('12 & 15. Resend verification cooldown, non-enumeration, and legacy unverified account migration', async () => {
  const agent = request.agent(app);

  // Simulate an existing legacy unverified account (is_email_verified = 0, no token yet)
  const userRole = await db.queryOne("SELECT id FROM roles WHERE name = 'user'");
  const legacyHash = await bcrypt.hash('LegacyPass@2026!', 10);
  const legacyInsert = await db.execute(
    `INSERT INTO users (role_id, full_name, email, password_hash, user_verification_status, is_email_verified, email_verified_at, account_status, is_demo)
     VALUES (?, 'Legacy User', 'legacy.member@example.com', ?, 'unverified', 0, NULL, 'active', 0)`,
    [userRole.id, legacyHash]
  );
  await db.execute('INSERT INTO user_profiles (user_id, preferred_language, trust_score) VALUES (?, ?, 50)', [legacyInsert.insertId, 'en']);

  // Confirm legacy unverified user is NOT auto-verified and cannot log in
  const loginCsrf = extractCsrf((await agent.get('/auth/login')).text);
  const legacyBlocked = await agent.post('/auth/login').type('form').send({
    _csrf: loginCsrf,
    email: 'legacy.member@example.com',
    password: 'LegacyPass@2026!'
  });
  assert.equal(legacyBlocked.status, 403);
  assert.match(legacyBlocked.text, /Please verify your email address before logging in\./);

  // Non-enumerating resend for unknown email returns 200 without leaking existence
  const resendPage = await agent.get('/auth/resend-verification');
  assert.equal(resendPage.status, 200);
  const resendCsrf = extractCsrf(resendPage.text);

  const unknownResend = await agent.post('/auth/resend-verification').type('form').send({
    _csrf: resendCsrf,
    email: 'does.not.exist@example.com'
  });
  assert.equal(unknownResend.status, 200);
  assert.equal(extractVerifyUrl(unknownResend.text), null);

  // First resend for legacy user succeeds and issues verification link
  const legacyResend1 = await agent.post('/auth/resend-verification').type('form').send({
    _csrf: resendCsrf,
    email: 'legacy.member@example.com'
  });
  assert.equal(legacyResend1.status, 200);
  const legacyLink = extractVerifyUrl(legacyResend1.text);
  assert.ok(legacyLink, 'Expected local verification link for unverified legacy account');

  // 12. Immediate second resend blocked by 60-second cooldown (429)
  const legacyResend2 = await agent.post('/auth/resend-verification').type('form').send({
    _csrf: resendCsrf,
    email: 'legacy.member@example.com'
  });
  assert.equal(legacyResend2.status, 429);
  assert.match(legacyResend2.text, /Please wait \d+ second\(s\) before requesting another verification email\./i);

  // Legacy user verifies via link and can now log in!
  const verifyLegacy = await agent.get(legacyLink.path);
  assert.equal(verifyLegacy.status, 200);
  assert.match(verifyLegacy.text, /Email Verification Successful/i);

  const loginCsrf2 = extractCsrf((await agent.get('/auth/login')).text);
  const legacyLoginOk = await agent.post('/auth/login').type('form').send({
    _csrf: loginCsrf2,
    email: 'legacy.member@example.com',
    password: 'LegacyPass@2026!'
  });
  assert.equal(legacyLoginOk.status, 302);
  assert.equal(legacyLoginOk.headers.location, '/dashboard');
});

test('13. Rate limiting enforces HTTP 429 on verification endpoints', async () => {
  process.env.TEST_ENFORCE_RATE_LIMIT = 'true';
  process.env.TEST_RATE_LIMIT_MAX = '3';
  try {
    const rateLimitedApp = createApp();
    let lastStatus = 200;
    for (let i = 0; i < 4; i++) {
      const res = await request(rateLimitedApp).get('/auth/verify-email?token=bad');
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429, 'Expected 429 Too Many Requests when rate limit is exceeded');
  } finally {
    delete process.env.TEST_ENFORCE_RATE_LIMIT;
    delete process.env.TEST_RATE_LIMIT_MAX;
  }
});

test('16 & 17. Production mode excludes demo records while preserving and showing real user records', async () => {
  // Create a genuine (is_demo = 0) lost report owned by verified realUserId
  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'wallets'");
  const div = await db.queryOne("SELECT id FROM divisions WHERE name = 'Dhaka'");
  const dist = await db.queryOne("SELECT id FROM districts WHERE name = 'Dhaka'");

  const itemRes = await db.execute(
    `INSERT INTO items (category_id, item_name, brand, color, description)
     VALUES (?, 'Genuine Real User Leather Cardholder', 'Bata', 'Black', 'Real user report that must stay visible in production.')`,
    [cat.id]
  );
  const lostRes = await db.execute(
    `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, approximate_location, lost_date, report_status, is_demo)
     VALUES ('LF-BD-2026-999901', ?, ?, ?, ?, 'Banani Road 11', '2026-12-25', 'published', 0)`,
    [realUserId, itemRes.insertId, div.id, dist.id]
  );
  const demoReport = await db.queryOne('SELECT id FROM lost_reports WHERE is_demo = 1 LIMIT 1');
  assert.ok(demoReport, 'Seeded demo lost report must exist');

  // Verify no "Demo Sample" badges in public listings even in non-production
  const devList = await request(app).get('/items/lost');
  assert.equal(devList.status, 200);
  assert.doesNotMatch(devList.text, /Demo Sample/i);
  assert.doesNotMatch(devList.text, /\(Demo\)/i);

  // Switch NODE_ENV to production dynamically to test public demo exclusion
  process.env.NODE_ENV = 'production';
  try {
    const prodHome = await request(app).get('/');
    assert.equal(prodHome.status, 200);
    assert.match(prodHome.text, /Genuine Real User Leather Cardholder/);
    assert.doesNotMatch(prodHome.text, /Black Samsung Galaxy A54 Smartphone/);

    const prodList = await request(app).get('/items/lost');
    assert.equal(prodList.status, 200);
    assert.match(prodList.text, /Genuine Real User Leather Cardholder/);
    assert.doesNotMatch(prodList.text, /Black Samsung Galaxy A54 Smartphone/);

    const prodApi = await request(app).get('/api/v1/search?type=lost');
    assert.equal(prodApi.status, 200);
    assert.ok(prodApi.body.items.every((item) => !item.is_demo), 'Production API must exclude all is_demo = 1 records');
    assert.ok(prodApi.body.items.some((item) => item.item_name === 'Genuine Real User Leather Cardholder'));

    const prodSuggest = await request(app).get('/api/v1/search/suggestions?q=Samsung');
    assert.equal(prodSuggest.status, 200);
    assert.equal(prodSuggest.body.suggestions.length, 0, 'Production search suggestions must exclude demo items');

    // Demo detail page hidden (404) from public in production; real detail page returns 200
    const demoDetail = await request(app).get(`/lost/${demoReport.id}`);
    assert.equal(demoDetail.status, 404);

    const realDetail = await request(app).get(`/lost/${lostRes.insertId}`);
    assert.equal(realDetail.status, 200);
    assert.match(realDetail.text, /Genuine Real User Leather Cardholder/);
  } finally {
    process.env.NODE_ENV = 'test';
  }
});
