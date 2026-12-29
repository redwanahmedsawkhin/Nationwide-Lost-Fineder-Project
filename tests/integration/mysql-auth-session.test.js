'use strict';

/**
 * Live AMPPS MySQL Authentication, Session Persistence & /api/health Integration Test.
 * Runs directly against the configured MySQL database (lostfinder_db) when reachable,
 * testing dotted Gmail registration/login, session survival across app restarts, RBAC,
 * and cleans up ONLY the synthetic test user created during this run.
 */
process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { createApp } = require('../../src/app');

function extractCsrf(html) {
  const metaMatch = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
  if (metaMatch) return metaMatch[1];
  const inputMatch = html.match(/name="_csrf"\s+value="([^"]+)"/i);
  return inputMatch ? inputMatch[1] : '';
}

const uniqueStamp = Date.now();
const dottedEmail = `qa.dotted.${uniqueStamp}@gmail.com`;
const testPassword = 'ValidPassword@2026!';
let createdUserId = null;
let mysqlAvailable = false;

test.before(async () => {
  try {
    const client = await db.initDatabase({
      client: 'mysql',
      database: env.db.database,
      allowFallback: false,
      forceReinit: true
    });
    mysqlAvailable = client === 'mysql';
  } catch (_) {
    mysqlAvailable = false;
  }
});

test.after(async () => {
  if (mysqlAvailable && createdUserId) {
    await db.execute('DELETE FROM audit_logs WHERE actor_id = ?', [createdUserId]).catch(() => {});
    await db.execute('DELETE FROM users WHERE id = ?', [createdUserId]).catch(() => {});
  }
  await db.closeDatabase();
});

test('AMPPS MySQL: GET /api/health confirms live MySQL connectivity without exposing secrets', async (t) => {
  if (!mysqlAvailable) return t.skip('AMPPS MySQL not reachable in this environment');

  const app = createApp();
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.database.connected, true);
  assert.equal(res.body.database.engine, 'mysql');
  const raw = JSON.stringify(res.body);
  assert.doesNotMatch(raw, /password|secret|root/i);
});

test('AMPPS MySQL: Dotted Gmail register -> logout -> login -> persistent session across app restart -> RBAC', async (t) => {
  if (!mysqlAvailable) return t.skip('AMPPS MySQL not reachable in this environment');

  const app1 = createApp();
  const agent = request.agent(app1);

  // 1. Register dotted Gmail user
  const regPage = await agent.get('/auth/register');
  assert.equal(regPage.status, 200);
  const csrfReg = extractCsrf(regPage.text);

  const regRes = await agent.post('/auth/register').type('form').send({
    _csrf: csrfReg,
    full_name: 'QA Dotted Gmail',
    email: dottedEmail,
    phone: '+8801712345678',
    password: testPassword,
    confirm_password: testPassword
  });
  assert.equal(regRes.status, 302);
  assert.equal(regRes.headers.location, '/auth/check-inbox');

  // Verify exact dotted email preserved in MySQL & starts unverified
  const userRow = await db.queryOne('SELECT id, email, password_hash, is_email_verified FROM users WHERE email = ?', [dottedEmail]);
  assert.ok(userRow, 'Dotted Gmail address must be preserved verbatim in MySQL users table');
  assert.notEqual(userRow.password_hash, testPassword, 'Password must be bcrypt-hashed');
  assert.equal(Number(userRow.is_email_verified), 0, 'New user must start unverified');
  createdUserId = userRow.id;

  // Complete mandatory email verification via single-use link
  const inboxPage = await agent.get('/auth/check-inbox');
  assert.equal(inboxPage.status, 200);
  const verifyMatch = inboxPage.text.match(/href="[^"]*(\/auth\/verify-email\?token=[0-9a-f]{64})"/i);
  assert.ok(verifyMatch, 'Expected single-use verification link in local test mode');
  const verifyRes = await agent.get(verifyMatch[1]);
  assert.equal(verifyRes.status, 200);
  assert.match(verifyRes.text, /Email Verification Successful/i);

  // Now log in with verified dotted Gmail
  const initialLoginCsrf = extractCsrf((await agent.get('/auth/login')).text);
  const initialLoginRes = await agent.post('/auth/login').type('form').send({
    _csrf: initialLoginCsrf,
    email: dottedEmail,
    password: testPassword
  });
  assert.equal(initialLoginRes.status, 302);
  assert.equal(initialLoginRes.headers.location, '/dashboard');

  // Verify dashboard accessible
  const dash1 = await agent.get('/dashboard');
  assert.equal(dash1.status, 200);
  assert.match(dash1.text, /QA Dotted Gmail/);

  // 2. Duplicate registration rejected
  const dupAgent = request.agent(app1);
  const dupCsrf = extractCsrf((await dupAgent.get('/auth/register')).text);
  const dupRes = await dupAgent.post('/auth/register').type('form').send({
    _csrf: dupCsrf,
    full_name: 'Dup User',
    email: dottedEmail,
    password: testPassword,
    confirm_password: testPassword
  });
  assert.equal(dupRes.status, 409);

  // 3. Logout destroys session
  const logoutCsrf = extractCsrf(dash1.text);
  const logoutRes = await agent.post('/auth/logout').type('form').send({ _csrf: logoutCsrf });
  assert.equal(logoutRes.status, 302);
  const afterLogoutDash = await agent.get('/dashboard');
  assert.equal(afterLogoutDash.status, 302);
  assert.match(afterLogoutDash.headers.location, /\/auth\/login/);

  // 4. Invalid password & unknown email rejected
  const loginPage = await agent.get('/auth/login');
  const csrfLogin = extractCsrf(loginPage.text);
  const badPw = await agent.post('/auth/login').type('form').send({
    _csrf: csrfLogin,
    email: dottedEmail,
    password: 'WrongPassword!'
  });
  assert.equal(badPw.status, 401);

  const badEmail = await agent.post('/auth/login').type('form').send({
    _csrf: csrfLogin,
    email: 'nonexistent.user@lostfinder.bd',
    password: testPassword
  });
  assert.equal(badEmail.status, 401);

  // 5. Valid login with dotted Gmail succeeds!
  const okLogin = await agent.post('/auth/login').type('form').send({
    _csrf: csrfLogin,
    email: dottedEmail,
    password: testPassword
  });
  assert.equal(okLogin.status, 302);
  assert.equal(okLogin.headers.location, '/dashboard');

  // Extract session cookie to test survival across a brand-new Express instance (simulating server restart)
  const setCookies = okLogin.headers['set-cookie'] || [];
  const sessionCookie = setCookies.find((c) => c.startsWith(`${env.session.name}=`));
  assert.ok(sessionCookie, 'Session cookie must be issued upon login');

  // 6. Simulate app restart with fresh createApp() and send ONLY the saved cookie
  const app2 = createApp();
  const persistedDash = await request(app2).get('/dashboard').set('Cookie', sessionCookie);
  assert.equal(persistedDash.status, 200, 'Session must survive application restart via MySQL sessions table');
  assert.match(persistedDash.text, /QA Dotted Gmail/);

  // 7. Normal user blocked from /admin
  const forbiddenAdmin = await request(app2).get('/admin').set('Cookie', sessionCookie);
  assert.equal(forbiddenAdmin.status, 403);

  // 8. Admin login succeeds and loads Chart.js analytics dashboard cleanly on MySQL 8.0
  const adminAgent = request.agent(app2);
  const adminLoginCsrf = extractCsrf((await adminAgent.get('/auth/login')).text);
  const adminLoginRes = await adminAgent.post('/auth/login').type('form').send({
    _csrf: adminLoginCsrf,
    email: env.seedAdmin.email,
    password: env.seedAdmin.password
  });
  assert.equal(adminLoginRes.status, 302);
  assert.equal(adminLoginRes.headers.location, '/admin');

  const adminDash = await adminAgent.get('/admin');
  assert.equal(adminDash.status, 200);
  assert.match(adminDash.text, /Admin Command Center/);
});
