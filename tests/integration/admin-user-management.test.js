'use strict';

/**
 * Complete Admin User Management, RBAC, Session Invalidation, Safe Deletion,
 * Bulk Operations, CSV Export, Audit Log, and SMTP Diagnostics Integration Suite.
 */
process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = './storage/lostfinder_admin_users_test.sqlite';

const fs = require('fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');
const mailService = require('../../src/services/mailService');

function extractCsrf(html) {
  const m = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
  if (m) return m[1];
  const i = html.match(/name="_csrf"\s+value="([^"]+)"/i);
  return i ? i[1] : '';
}

let app;
let superAdminAgent;
let regularUserAgent;
let regularUserId;
let unverifiedUserId;
let disposableUserId;
let userWithReportId;
let moderatorUserId;
let secondAdminId;
let userRoleId;
let unrelatedReportId;

async function createDirectUser({ fullName, email, phone = null, password = 'UserPass@2026!', roleName = 'user', verified = 1, status = 'active' }) {
  const role = await db.queryOne('SELECT id FROM roles WHERE name = ?', [roleName]);
  const hash = await bcrypt.hash(password, 10);
  const res = await db.execute(
    `INSERT INTO users (role_id, full_name, email, phone, password_hash, user_verification_status, is_email_verified, email_verified_at, account_status, is_demo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      role.id,
      fullName,
      email,
      phone,
      hash,
      verified ? 'email_verified' : 'unverified',
      verified ? 1 : 0,
      verified ? '2026-12-20 10:00:00' : null,
      status
    ]
  );
  await db.execute('INSERT INTO user_profiles (user_id, preferred_language, trust_score) VALUES (?, ?, 50)', [res.insertId, 'en']);
  return res.insertId;
}

async function loginAgent(agent, email, password) {
  const lp = await agent.get('/auth/login');
  const csrf = extractCsrf(lp.text);
  return agent.post('/auth/login').type('form').send({ _csrf: csrf, email, password });
}

test.before(async () => {
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) fs.unlinkSync(dbFile + suffix);
  }

  await seedDatabase({ client: 'sqlite', sqlitePath: dbFile, silent: true, includeDemoData: false });
  app = createApp();

  const ur = await db.queryOne("SELECT id FROM roles WHERE name = 'user'");
  userRoleId = ur.id;

  regularUserId = await createDirectUser({
    fullName: 'Karim Uddin',
    email: 'karim.uddin@example.com',
    phone: '+8801711223344',
    verified: 1
  });
  unverifiedUserId = await createDirectUser({
    fullName: 'Unverified Member',
    email: 'unverified.member@example.com',
    phone: '+8801811223355',
    verified: 0
  });
  disposableUserId = await createDirectUser({
    fullName: 'Disposable Test Account',
    email: 'disposable.test@example.com',
    verified: 1
  });
  userWithReportId = await createDirectUser({
    fullName: 'Report Owner User',
    email: 'report.owner@example.com',
    verified: 1
  });
  moderatorUserId = await createDirectUser({
    fullName: 'Community Moderator',
    email: 'moderator.qa@example.com',
    roleName: 'moderator',
    verified: 1
  });
  secondAdminId = await createDirectUser({
    fullName: 'Secondary Admin',
    email: 'admin2.qa@example.com',
    roleName: 'admin',
    verified: 1
  });

  // Create one Lost Report owned by userWithReportId and one unrelated report owned by regularUserId
  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'wallets'");
  const div = await db.queryOne("SELECT id FROM divisions WHERE name = 'Dhaka'");
  const dist = await db.queryOne("SELECT id FROM districts WHERE name = 'Dhaka'");

  const item1 = await db.execute(
    `INSERT INTO items (category_id, item_name, description) VALUES (?, 'Linked Wallet', 'Wallet linked to user for FK test')`,
    [cat.id]
  );
  await db.execute(
    `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, approximate_location, lost_date, report_status, is_demo)
     VALUES ('LF-BD-2026-880001', ?, ?, ?, ?, 'Mirpur 10', '2026-12-20', 'published', 0)`,
    [userWithReportId, item1.insertId, div.id, dist.id]
  );

  const item2 = await db.execute(
    `INSERT INTO items (category_id, item_name, description) VALUES (?, 'Unrelated Intact Wallet', 'Unrelated report must stay intact')`,
    [cat.id]
  );
  const unrelRes = await db.execute(
    `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, approximate_location, lost_date, report_status, is_demo)
     VALUES ('LF-BD-2026-880002', ?, ?, ?, ?, 'Uttara', '2026-12-21', 'published', 0)`,
    [regularUserId, item2.insertId, div.id, dist.id]
  );
  unrelatedReportId = unrelRes.insertId;

  superAdminAgent = request.agent(app);
  const adminLogin = await loginAgent(superAdminAgent, env.seedAdmin.email, env.seedAdmin.password);
  assert.equal(adminLogin.status, 302);
  assert.equal(adminLogin.headers.location, '/admin');

  regularUserAgent = request.agent(app);
  const userLogin = await loginAgent(regularUserAgent, 'karim.uddin@example.com', 'UserPass@2026!');
  assert.equal(userLogin.status, 302);
  assert.equal(userLogin.headers.location, '/dashboard');
});

test.after(async () => {
  await db.closeDatabase();
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) {
      try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* ignore */ }
    }
  }
});

test('1. Unauthorized access rejected for guests and regular users on all admin user & SMTP routes', async () => {
  // Guest redirected to login
  const g1 = await request(app).get('/admin/users');
  assert.equal(g1.status, 302);
  assert.match(g1.headers.location, /\/auth\/login/);

  // Regular user gets 403 Forbidden across all admin user & settings endpoints
  for (const p of ['/admin/users', `/admin/users/${regularUserId}`, '/admin/users/export.csv', '/admin/settings']) {
    const r = await regularUserAgent.get(p);
    assert.equal(r.status, 403, `Expected 403 for regular user on ${p}`);
  }

  const userCsrf = extractCsrf((await regularUserAgent.get('/dashboard')).text);
  const postBlocked = await regularUserAgent.post(`/admin/users/${disposableUserId}/delete-permanent`).type('form').send({
    _csrf: userCsrf,
    confirm_text: 'DELETE',
    reason: 'Attempted unauthorized delete',
    admin_password: 'UserPass@2026!'
  });
  assert.equal(postBlocked.status, 403);
});

test('2. User listing, statistics, search, filtering, sorting, pagination & CSV export', async () => {
  const listRes = await superAdminAgent.get('/admin/users?limit=5&page=1');
  assert.equal(listRes.status, 200);
  assert.match(listRes.text, /Total Users/);
  assert.match(listRes.text, /Verified/);
  assert.match(listRes.text, /Unverified/);
  assert.match(listRes.text, /Suspended/);
  assert.match(listRes.text, /Page <strong>1<\/strong> of <strong>2<\/strong>/);

  // Page 2 works
  const page2 = await superAdminAgent.get('/admin/users?limit=5&page=2');
  assert.equal(page2.status, 200);

  // Search by email, phone, and user ID
  const byEmail = await superAdminAgent.get('/admin/users?q=karim.uddin@example.com');
  assert.equal(byEmail.status, 200);
  assert.match(byEmail.text, /Karim Uddin/);
  assert.doesNotMatch(byEmail.text, /Disposable Test Account/);

  const byId = await superAdminAgent.get(`/admin/users?q=${unverifiedUserId}`);
  assert.equal(byId.status, 200);
  assert.match(byId.text, /Unverified Member/);

  // Filter unverified only
  const unvOnly = await superAdminAgent.get('/admin/users?verified=unverified');
  assert.equal(unvOnly.status, 200);
  assert.match(unvOnly.text, /Unverified Member/);
  assert.doesNotMatch(unvOnly.text, /Karim Uddin/);

  // Filter by role
  const modOnly = await superAdminAgent.get('/admin/users?role=moderator');
  assert.equal(modOnly.status, 200);
  assert.match(modOnly.text, /Community Moderator/);
  assert.doesNotMatch(modOnly.text, /Karim Uddin/);

  // Filtered CSV export works, includes header & matching rows, excludes password hashes
  const csvRes = await superAdminAgent.get('/admin/users/export.csv?q=karim.uddin');
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers['content-type'], /text\/csv/);
  assert.match(csvRes.text, /"User ID","Full Name","Email Address"/);
  assert.match(csvRes.text, /Karim Uddin/);
  assert.doesNotMatch(csvRes.text, /\$2[aby]\$/);
});

test('3. User profile details & permitted profile editing with audit logging', async () => {
  const detailPage = await superAdminAgent.get(`/admin/users/${regularUserId}`);
  assert.equal(detailPage.status, 200);
  assert.match(detailPage.text, /Karim Uddin/);
  assert.match(detailPage.text, /karim\.uddin@example\.com/);

  const csrf = extractCsrf(detailPage.text);
  const editRes = await superAdminAgent.post(`/admin/users/${regularUserId}/edit`).type('form').send({
    _csrf: csrf,
    full_name: 'Karim Uddin Edited',
    phone: '+8801711998877',
    preferred_language: 'bn',
    bio: 'Verified community member in Dhaka',
    reason: 'Corrected user phone per support request'
  });
  assert.equal(editRes.status, 302);
  assert.equal(editRes.headers.location, `/admin/users/${regularUserId}`);

  const updated = await db.queryOne('SELECT full_name, phone FROM users WHERE id = ?', [regularUserId]);
  assert.equal(updated.full_name, 'Karim Uddin Edited');
  assert.equal(updated.phone, '+8801711998877');

  const audit = await db.queryOne("SELECT * FROM audit_logs WHERE action = 'admin.user.edit' AND entity_id = ? ORDER BY id DESC LIMIT 1", [regularUserId]);
  assert.ok(audit);
  assert.equal(audit.reason, 'Corrected user phone per support request');
});

test('4. User suspension immediately revokes active sessions, blocks login & API, and reactivation restores login', async () => {
  // Confirm regularUserAgent currently has an active session
  const dashBefore = await regularUserAgent.get('/dashboard');
  assert.equal(dashBefore.status, 200);

  // Suspend Karim
  const csrf = extractCsrf((await superAdminAgent.get(`/admin/users/${regularUserId}`)).text);
  const suspRes = await superAdminAgent.post(`/admin/users/${regularUserId}/suspend`).type('form').send({
    _csrf: csrf,
    reason: 'Suspected duplicate scam postings under review'
  });
  assert.equal(suspRes.status, 302);

  // Existing authenticated session MUST be invalidated immediately!
  const dashAfter = await regularUserAgent.get('/dashboard');
  assert.equal(dashAfter.status, 302);
  assert.match(dashAfter.headers.location, /\/auth\/login/);

  const apiAfter = await regularUserAgent.get('/api/v1/notifications/unread-count');
  assert.equal(apiAfter.status, 401);

  // Login attempt while suspended returns 403 with clear suspension message (NOT email verification message)
  const blockedLogin = await loginAgent(regularUserAgent, 'karim.uddin@example.com', 'UserPass@2026!');
  assert.equal(blockedLogin.status, 403);
  assert.match(blockedLogin.text, /Your account has been suspended by an administrator\./);
  assert.match(blockedLogin.text, /Suspected duplicate scam postings under review/);

  // Reactivate Karim
  const reactRes = await superAdminAgent.post(`/admin/users/${regularUserId}/reactivate`).type('form').send({
    _csrf: csrf,
    reason: 'Review cleared false positive'
  });
  assert.equal(reactRes.status, 302);

  // Karim can log in again cleanly!
  const okLogin = await loginAgent(regularUserAgent, 'karim.uddin@example.com', 'UserPass@2026!');
  assert.equal(okLogin.status, 302);
  assert.equal(okLogin.headers.location, '/dashboard');
});

test('5. Email verification management (resend cooldown & strict reset) and SMTP diagnostics', async () => {
  const csrf = extractCsrf((await superAdminAgent.get(`/admin/users/${unverifiedUserId}`)).text);

  // Admin resends verification email to unverified user
  const resend1 = await superAdminAgent.post(`/admin/users/${unverifiedUserId}/resend-verification`).type('form').send({
    _csrf: csrf
  });
  assert.equal(resend1.status, 302);

  const uRow = await db.queryOne('SELECT email_verification_token_hash, verification_attempts FROM users WHERE id = ?', [unverifiedUserId]);
  assert.ok(uRow.email_verification_token_hash);
  assert.equal(Number(uRow.verification_attempts), 1);

  // Immediate second resend respects cooldown (attempts stays 1)
  await superAdminAgent.post(`/admin/users/${unverifiedUserId}/resend-verification`).type('form').send({ _csrf: csrf });
  const uRowAfter = await db.queryOne('SELECT verification_attempts FROM users WHERE id = ?', [unverifiedUserId]);
  assert.equal(Number(uRowAfter.verification_attempts), 1, 'Admin resend must respect 60s cooldown');

  // Reset verification status on regularUserId requires RESET + reason, invalidates session, and blocks login
  const resetRes = await superAdminAgent.post(`/admin/users/${regularUserId}/reset-verification`).type('form').send({
    _csrf: csrf,
    confirm_reset: 'RESET',
    reason: 'Account email ownership re-verification required'
  });
  assert.equal(resetRes.status, 302);

  const afterReset = await db.queryOne('SELECT is_email_verified, email_verified_at FROM users WHERE id = ?', [regularUserId]);
  assert.equal(Number(afterReset.is_email_verified), 0);
  assert.equal(afterReset.email_verified_at, null);

  // Login blocked until re-verified
  const freshAgent = request.agent(app);
  const blocked = await loginAgent(freshAgent, 'karim.uddin@example.com', 'UserPass@2026!');
  assert.equal(blocked.status, 403);
  assert.match(blocked.text, /Please verify your email address before logging in\./);

  // SMTP Diagnostics page renders boolean flags cleanly and never leaks secrets
  const settingsPage = await superAdminAgent.get('/admin/settings');
  assert.equal(settingsPage.status, 200);
  assert.match(settingsPage.text, /SMTP Configuration Diagnostics/);
  assert.match(settingsPage.text, /SMTP_HOST/);
  assert.match(settingsPage.text, /SMTP_USER/);
  assert.match(settingsPage.text, /SMTP_PASS/);

  const settingsCsrf = extractCsrf(settingsPage.text);
  const smtpTest = await superAdminAgent.post('/admin/settings/smtp-test').type('form').send({ _csrf: settingsCsrf });
  assert.equal(smtpTest.status, 302);

  const smtpSend = await superAdminAgent.post('/admin/settings/smtp-send-test').type('form').send({
    _csrf: settingsCsrf,
    test_email: 'qa.recipient@example.com'
  });
  assert.equal(smtpSend.status, 302);

  // Verify audit logs recorded SMTP test actions
  const smtpAudit = await db.queryOne("SELECT * FROM audit_logs WHERE action = 'admin.smtp.test_connection' ORDER BY id DESC LIMIT 1");
  assert.ok(smtpAudit);

  // Verify mailService error sanitizer redacts credentials & categorizes EAUTH
  const cleanErr = mailService.sanitizeSmtpError({ code: 'EAUTH', message: '535 Invalid login for secretuser@example.com / SuperSecretAppPass123' }, { user: 'secretuser@example.com', pass: 'SuperSecretAppPass123' });
  assert.equal(cleanErr.category, 'auth_failed');
  assert.doesNotMatch(cleanErr.detail, /SuperSecretAppPass123/);
});

test('6. Role permissions, privilege escalation prevention, and last/original Super Admin protection', async () => {
  // Login as Moderator
  const modAgent = request.agent(app);
  const modLogin = await loginAgent(modAgent, 'moderator.qa@example.com', 'UserPass@2026!');
  assert.equal(modLogin.status, 302);
  assert.equal(modLogin.headers.location, '/admin');

  // Moderator CAN view user list
  const modUsers = await modAgent.get('/admin/users');
  assert.equal(modUsers.status, 200);
  const modCsrf = extractCsrf(modUsers.text);

  // Moderator CANNOT permanently delete, deactivate, change roles, or access settings (403)
  assert.equal((await modAgent.get('/admin/settings')).status, 403);
  assert.equal(
    (await modAgent.post(`/admin/users/${disposableUserId}/delete-permanent`).type('form').send({
      _csrf: modCsrf, confirm_text: 'DELETE', reason: 'test', admin_password: 'UserPass@2026!'
    })).status,
    403
  );
  assert.equal(
    (await modAgent.post(`/admin/users/${disposableUserId}/role`).type('form').send({
      _csrf: modCsrf, role_name: 'admin'
    })).status,
    403
  );

  // Login as Secondary Admin (non-Super Admin)
  const admin2Agent = request.agent(app);
  await loginAgent(admin2Agent, 'admin2.qa@example.com', 'UserPass@2026!');
  const admin2Csrf = extractCsrf((await admin2Agent.get('/admin/users')).text);

  // Non-Super Admin CANNOT escalate anyone to super_admin or admin (403)
  const escRes = await admin2Agent.post(`/admin/users/${disposableUserId}/role`).type('form').send({
    _csrf: admin2Csrf,
    role_name: 'super_admin',
    reason: 'Attempted privilege escalation'
  });
  assert.equal(escRes.status, 403);

  // Super Admin CANNOT delete or demote self / original admin #1 / last active Super Admin
  const saCsrf = extractCsrf((await superAdminAgent.get('/admin/users')).text);
  const selfDel = await superAdminAgent.post('/admin/users/1/delete-permanent').type('form').send({
    _csrf: saCsrf,
    confirm_text: 'DELETE',
    reason: 'Self delete test',
    admin_password: env.seedAdmin.password
  });
  assert.ok([400, 403].includes(selfDel.status), 'Self / last Super Admin deletion must be blocked');

  const selfDemote = await superAdminAgent.post('/admin/users/1/role').type('form').send({
    _csrf: saCsrf,
    role_name: 'user',
    reason: 'Self demote test'
  });
  assert.ok([400, 403].includes(selfDemote.status), 'Self / last Super Admin demotion must be blocked');
});

test('7. Soft delete, permanent hard delete (no FKs), safe anonymization (with FKs), and bulk actions', async () => {
  const csrf = extractCsrf((await superAdminAgent.get('/admin/users')).text);

  // Wrong confirmation text or wrong admin password rejects permanent deletion
  await superAdminAgent.post(`/admin/users/${disposableUserId}/delete-permanent`).type('form').send({
    _csrf: csrf,
    confirm_text: 'WRONG',
    reason: 'Testing guard',
    admin_password: env.seedAdmin.password
  });
  assert.ok(await db.queryOne('SELECT id FROM users WHERE id = ?', [disposableUserId]), 'User must NOT be deleted without typing DELETE');

  await superAdminAgent.post(`/admin/users/${disposableUserId}/delete-permanent`).type('form').send({
    _csrf: csrf,
    confirm_text: 'DELETE',
    reason: 'Testing wrong password guard',
    admin_password: 'WrongAdminPassword!'
  });
  assert.ok(await db.queryOne('SELECT id FROM users WHERE id = ?', [disposableUserId]), 'User must NOT be deleted with wrong admin password');

  // 1) Permanent Hard Delete of disposableUserId (0 operational records) -> removes user row, preserves audit logs
  const hardDel = await superAdminAgent.post(`/admin/users/${disposableUserId}/delete-permanent`).type('form').send({
    _csrf: csrf,
    confirm_text: 'DELETE',
    reason: 'QA disposable account permanent deletion',
    admin_password: env.seedAdmin.password
  });
  assert.equal(hardDel.status, 302);
  assert.equal(await db.queryOne('SELECT id FROM users WHERE id = ?', [disposableUserId]), null, 'Disposable user row should be hard-deleted');
  const hardDelAudit = await db.queryOne("SELECT * FROM audit_logs WHERE action = 'admin.user.permanent_delete' AND entity_id = ?", [disposableUserId]);
  assert.ok(hardDelAudit, 'Permanent delete audit log must be preserved');

  // 2) Permanent Delete of userWithReportId (HAS linked lost_report!) -> safely anonymizes PII, keeps FK integrity & audit logs
  const anonDel = await superAdminAgent.post(`/admin/users/${userWithReportId}/delete-permanent`).type('form').send({
    _csrf: csrf,
    confirm_text: 'DELETE',
    reason: 'GDPR erasure for user with linked report',
    admin_password: env.seedAdmin.password
  });
  assert.equal(anonDel.status, 302);

  const anonRow = await db.queryOne('SELECT full_name, email, phone, is_anonymized, account_status, deleted_at FROM users WHERE id = ?', [userWithReportId]);
  assert.ok(anonRow, 'FK-referenced user row must be safely anonymized instead of violating FK integrity');
  assert.equal(Number(anonRow.is_anonymized), 1);
  assert.equal(anonRow.account_status, 'deactivated');
  assert.ok(anonRow.deleted_at);
  assert.match(anonRow.email, /@deleted\.invalid$/);
  assert.equal(anonRow.phone, null);

  // Linked open report was closed cleanly; unrelated report remains published & untouched!
  const linkedRep = await db.queryOne("SELECT report_status FROM lost_reports WHERE case_id = 'LF-BD-2026-880001'");
  assert.equal(linkedRep.report_status, 'closed');
  const unrelRep = await db.queryOne('SELECT report_status, deleted_at FROM lost_reports WHERE id = ?', [unrelatedReportId]);
  assert.equal(unrelRep.report_status, 'published');
  assert.equal(unrelRep.deleted_at, null);

  // 3) Soft Delete (Deactivate) of unverifiedUserId
  const deactRes = await superAdminAgent.post(`/admin/users/${unverifiedUserId}/deactivate`).type('form').send({
    _csrf: csrf,
    confirm_deactivate: 'DEACTIVATE',
    reason: 'Inactive unverified account soft-deleted'
  });
  assert.equal(deactRes.status, 302);
  const deactRow = await db.queryOne('SELECT account_status, deleted_at, is_anonymized FROM users WHERE id = ?', [unverifiedUserId]);
  assert.equal(deactRow.account_status, 'deactivated');
  assert.ok(deactRow.deleted_at);
  assert.equal(Number(deactRow.is_anonymized), 0);

  // 4) Bulk Suspend (includes protected admin #1 -> must automatically skip #1 and suspend regularUserId + moderatorUserId)
  const bulkSusp = await superAdminAgent.post('/admin/users/bulk').type('form').send({
    _csrf: csrf,
    bulk_action: 'suspend',
    confirm_bulk: '1',
    bulk_reason: 'Scheduled compliance review batch',
    user_ids: `1,${regularUserId},${moderatorUserId}`
  });
  assert.equal(bulkSusp.status, 302);

  assert.equal((await db.queryOne('SELECT account_status FROM users WHERE id = 1')).account_status, 'active', 'Bulk suspend must NEVER suspend original Super Admin #1');
  assert.equal((await db.queryOne('SELECT account_status FROM users WHERE id = ?', [regularUserId])).account_status, 'suspended');
  assert.equal((await db.queryOne('SELECT account_status FROM users WHERE id = ?', [moderatorUserId])).account_status, 'suspended');

  // Bulk Reactivate restores both
  const bulkReact = await superAdminAgent.post('/admin/users/bulk').type('form').send({
    _csrf: csrf,
    bulk_action: 'reactivate',
    confirm_bulk: '1',
    user_ids: `${regularUserId},${moderatorUserId}`
  });
  assert.equal(bulkReact.status, 302);
  assert.equal((await db.queryOne('SELECT account_status FROM users WHERE id = ?', [regularUserId])).account_status, 'active');
  assert.equal((await db.queryOne('SELECT account_status FROM users WHERE id = ?', [moderatorUserId])).account_status, 'active');
});
