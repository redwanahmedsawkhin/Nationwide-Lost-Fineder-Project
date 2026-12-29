'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const mailService = require('../../src/services/mailService');
const aiService = require('../../src/services/aiService');
const { createApp } = require('../../src/app');

function extractCsrf(html) {
  const m = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
  if (m) return m[1];
  const i = html.match(/name="_csrf"\s+value="([^"]+)"/i);
  return i ? i[1] : '';
}

let mysqlReady = false;
let fallbackUserId = null;
const fallbackEmail = `fallback.qa.${Date.now()}@gmail.com`;

test.before(async () => {
  try {
    const client = await db.initDatabase({
      client: 'mysql',
      database: env.db.database,
      allowFallback: false,
      forceReinit: true
    });
    mysqlReady = client === 'mysql';
  } catch (_) {
    mysqlReady = false;
  }
});

test.after(async () => {
  if (mysqlReady && fallbackUserId) {
    await db.execute('DELETE FROM audit_logs WHERE actor_id = ?', [fallbackUserId]).catch(() => {});
    await db.execute('DELETE FROM users WHERE id = ?', [fallbackUserId]).catch(() => {});
  }
  await db.closeDatabase();
});

test('Local Fallback: Mail service never falsely claims external delivery when SMTP is unset', async () => {
  const res = await mailService.sendEmail({
    to: 'test@lostfinder.bd',
    subject: 'Fallback Verification',
    text: 'Test body'
  });
  if (!mailService.isSmtpConfigured()) {
    assert.equal(res.sent, false, 'Simulated local mail must report sent: false');
    assert.equal(res.simulated, true);
    assert.equal(res.mode, 'local_preview');
  }
});

test('Local Fallback: Password reset & profile OTP work honestly with simulated dev notices and never expose secrets', async (t) => {
  if (!mysqlReady) return t.skip('AMPPS MySQL not reachable');

  const app = createApp();
  const agent = request.agent(app);

  // Register test user -> verify email -> log in
  const regCsrf = extractCsrf((await agent.get('/auth/register')).text);
  const regRes = await agent.post('/auth/register').type('form').send({
    _csrf: regCsrf,
    full_name: 'Fallback QA',
    email: fallbackEmail,
    phone: '+8801712340000',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(regRes.status, 302);
  assert.equal(regRes.headers.location, '/auth/check-inbox');
  const uRow = await db.queryOne('SELECT id FROM users WHERE email = ?', [fallbackEmail]);
  fallbackUserId = uRow.id;

  const inboxPage = await agent.get('/auth/check-inbox');
  assert.equal(inboxPage.status, 200);
  const verifyMatch = inboxPage.text.match(/href="[^"]*(\/auth\/verify-email\?token=[0-9a-f]{64})"/i);
  assert.ok(verifyMatch, 'Expected local dev verification link on check-inbox');
  const verifyRes = await agent.get(verifyMatch[1]);
  assert.equal(verifyRes.status, 200);

  const loginInitCsrf = extractCsrf((await agent.get('/auth/login')).text);
  const loginInitRes = await agent.post('/auth/login').type('form').send({
    _csrf: loginInitCsrf,
    email: fallbackEmail,
    password: 'Password@2026!'
  });
  assert.equal(loginInitRes.status, 302);
  assert.equal(loginInitRes.headers.location, '/dashboard');

  // Profile page clearly states simulated fallback when SMTP/SMS unconfigured
  const profPage = await agent.get('/profile');
  assert.equal(profPage.status, 200);
  assert.match(profPage.text, /Local Dev Fallback/i);
  assert.match(profPage.text, /no real SMS is sent/i);

  // Request simulated Phone OTP and confirm verification
  const profCsrf = extractCsrf(profPage.text);
  const reqOtp = await agent.post('/profile/verify/request').type('form').send({
    _csrf: profCsrf,
    purpose: 'phone_otp'
  });
  assert.equal(reqOtp.status, 302);

  const profAfter = await agent.get('/profile');
  assert.match(profAfter.text, /Simulated Local Phone OTP \(no external SMS sent\)/);
  const otpMatch = profAfter.text.match(/Dev Mode Only:\s*(\d{6})/);
  assert.ok(otpMatch, 'Expected simulated 6-digit OTP in non-production dev mode');

  const confirmCsrf = extractCsrf(profAfter.text);
  const confirmRes = await agent.post('/profile/verify/confirm').type('form').send({
    _csrf: confirmCsrf,
    purpose: 'phone_otp',
    otp_code: otpMatch[1]
  });
  assert.equal(confirmRes.status, 302);

  const verifiedRow = await db.queryOne('SELECT is_phone_verified, user_verification_status FROM users WHERE id = ?', [fallbackUserId]);
  assert.equal(verifiedRow.is_phone_verified, 1);
  assert.equal(verifiedRow.user_verification_status, 'phone_verified');

  // Test AI local fallback works without OPENAI_API_KEY
  const aiResult = await aiService.assistReportExtraction('I found a blue Dell laptop near Dhanmondi Dhaka today afternoon.');
  assert.equal(aiResult.provider, 'local_deterministic');
  assert.equal(aiResult.extracted.brand, 'Dell');
  assert.equal(aiResult.extracted.color, 'Blue');
  assert.equal(aiResult.extracted.district_name, 'Dhaka');

  // Logout and test forgot-password fallback notice + actual password reset
  const logoutCsrf = extractCsrf((await agent.get('/dashboard')).text);
  await agent.post('/auth/logout').type('form').send({ _csrf: logoutCsrf });

  const fpPage = await agent.get('/auth/forgot-password');
  assert.equal(fpPage.status, 200);
  assert.match(fpPage.text, /Local Fallback Mode/i);
  const fpCsrf = extractCsrf(fpPage.text);
  const fpSubmit = await agent.post('/auth/forgot-password').type('form').send({
    _csrf: fpCsrf,
    email: fallbackEmail
  });
  assert.equal(fpSubmit.status, 200);
  assert.match(fpSubmit.text, /No external email was sent/i);
  const resetOtpMatch = fpSubmit.text.match(/hidden in production\):\s*(\d{6})/);
  assert.ok(resetOtpMatch, 'Expected simulated password reset OTP in non-production');

  const resetCsrf = extractCsrf(fpSubmit.text);
  const resetRes = await agent.post('/auth/reset-password').type('form').send({
    _csrf: resetCsrf,
    email: fallbackEmail,
    otp_code: resetOtpMatch[1],
    new_password: 'NewPassword@2026!'
  });
  assert.equal(resetRes.status, 302);
  assert.equal(resetRes.headers.location, '/auth/login');

  // Confirm login works with new password
  const loginCsrf = extractCsrf((await agent.get('/auth/login')).text);
  const loginOk = await agent.post('/auth/login').type('form').send({
    _csrf: loginCsrf,
    email: fallbackEmail,
    password: 'NewPassword@2026!'
  });
  assert.equal(loginOk.status, 302);
  assert.equal(loginOk.headers.location, '/dashboard');
});
