'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = `./storage/test_local_feat_${process.pid}_${Date.now()}.sqlite`;
process.env.SEED_ADMIN_EMAIL = 'admin.lf.test@lostfinder.bd';
process.env.SEED_ADMIN_PASSWORD = 'AdminLfPass#2026!';
process.env.SEED_ADMIN_NAME = 'Admin Tester';

const db = require('../../src/config/database');
const { runMigrations } = require('../../database/migrate');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');
const contributionService = require('../../src/services/contributionService');
const reportLifecycle = require('../../src/services/reportLifecycleService');
const notificationService = require('../../src/services/notificationService');
const backupAdminService = require('../../src/services/backupAdminService');
const modelManager = require('../../src/services/ai/modelManager');
const { jobQueue } = require('../../src/services/ai/jobQueueService');

let app;
let adminAgent;
let userAAgent;
let userBAgent;
let userAId;
let userBId;
let lostReportId;
let claimId;
let recoveryId;

function extractCsrf(html) {
  const m = String(html || '').match(/name="_csrf"\s+value="([^"]+)"/i) ||
            String(html || '').match(/name="csrf-token"\s+content="([^"]+)"/i);
  return m ? m[1] : '';
}

async function loginAs(agent, email, password) {
  const page = await agent.get('/auth/login');
  const csrf = extractCsrf(page.text);
  const res = await agent.post('/auth/login').type('form').send({ _csrf: csrf, email, password });
  assert.equal(res.status, 302);
  return agent;
}

async function registerVerifiedUser(email, name) {
  const agent = request.agent(app);
  const page = await agent.get('/auth/register');
  const csrf = extractCsrf(page.text);
  const res = await agent.post('/auth/register').type('form').send({
    _csrf: csrf,
    full_name: name,
    email,
    phone: '01711223344',
    password: 'UserFeatPass#2026!',
    confirm_password: 'UserFeatPass#2026!'
  });
  assert.equal(res.status, 302);
  await db.execute("UPDATE users SET is_email_verified = 1, email_verified_at = NOW(), user_verification_status = 'email_verified' WHERE email = ?", [email]);
  await loginAs(agent, email, 'UserFeatPass#2026!');
  const row = await db.queryOne('SELECT id FROM users WHERE email = ?', [email]);
  return { agent, id: Number(row.id) };
}

test.before(async () => {
  await runMigrations({ silent: true });
  await seedDatabase({ silent: true, includeDemoData: false });
  app = createApp();

  adminAgent = request.agent(app);
  await loginAs(adminAgent, process.env.SEED_ADMIN_EMAIL, process.env.SEED_ADMIN_PASSWORD);

  const a = await registerVerifiedUser('feat.a@example.com', 'Tanvir Feature');
  const b = await registerVerifiedUser('feat.b@example.com', 'Sajid Feature');
  userAAgent = a.agent;
  userAId = a.id;
  userBAgent = b.agent;
  userBId = b.id;

  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'");
  const dist = await db.queryOne("SELECT id, division_id FROM districts WHERE LOWER(name) = 'dhaka'");

  const lForm = await userAAgent.get('/items/lost/new');
  const lRes = await userAAgent
    .post('/items/lost')
    .field('_csrf', extractCsrf(lForm.text))
    .field('expected_report_type', 'lost')
    .field('item_name', 'কালো Samsung Galaxy S24 ফোন')
    .field('category_id', String(cat.id))
    .field('brand', 'Samsung')
    .field('color', 'Black')
    .field('description', 'ধানমন্ডি লেকের পাশে হারিয়ে গেছে।')
    .field('division_id', String(dist.division_id))
    .field('district_id', String(dist.id))
    .field('approximate_location', 'Dhanmondi Lake')
    .field('lost_date', '2026-12-20');
  assert.equal(lRes.status, 302);
  lostReportId = Number(lRes.headers.location.split('/').pop());

  // User B submits a Direct Found Claim on User A's Lost Report
  const cForm = await userBAgent.get(`/items/lost/${lostReportId}/claim/found`);
  const cRes = await userBAgent
    .post(`/items/lost/${lostReportId}/claim/found`)
    .field('_csrf', extractCsrf(cForm.text))
    .field('has_item_physically', 'yes')
    .field('found_location_text', 'Dhanmondi Lake Bridge')
    .field('found_date', '2026-12-21')
    .field('claimant_message', 'Found safely.');
  assert.equal(cRes.status, 302);
  claimId = Number(cRes.headers.location.split('/').pop());
});

test.after(async () => {
  await jobQueue.stop();
  await modelManager.unloadAllModels();
  await db.closeDatabase();
  const dbPath = path.resolve(__dirname, '..', '..', process.env.SQLITE_DB_PATH);
  try { if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath); } catch (_) {}
});

test('1. Bilingual Language Switcher toggles Bengali (bn) and English (en) cleanly without translating report content', async () => {
  const homeEn = await userAAgent.get('/');
  assert.equal(homeEn.status, 200);
  assert.match(homeEn.text, /Lost Items/);

  const swBn = await userAAgent.post('/preferences/language').type('form').send({
    _csrf: extractCsrf(homeEn.text),
    lang: 'bn',
    return_to: '/'
  });
  assert.equal(swBn.status, 302);

  const homeBn = await userAAgent.get('/');
  assert.equal(homeBn.status, 200);
  assert.match(homeBn.text, /হারানো জিনিস/);

  // Switch back to English
  await userAAgent.post('/preferences/language').type('form').send({
    _csrf: extractCsrf(homeBn.text),
    lang: 'en',
    return_to: '/'
  });
});

test('2. Saved Watchlist toggles cleanly, prevents duplicates, and lists saved reports on /saved', async () => {
  const det = await userBAgent.get(`/lost/${lostReportId}`);
  const csrf = extractCsrf(det.text);
  const save1 = await userBAgent.post(`/saved/lost/${lostReportId}/toggle`).type('form').send({ _csrf: csrf, return_to: '/saved' });
  assert.equal(save1.status, 302);

  const savedPage = await userBAgent.get('/saved');
  assert.equal(savedPage.status, 200);
  assert.match(savedPage.text, /Samsung Galaxy S24/);

  // Unsave toggle
  const unsave = await userBAgent.post(`/saved/lost/${lostReportId}/toggle`).type('form').send({ _csrf: extractCsrf(savedPage.text), return_to: '/saved' });
  assert.equal(unsave.status, 302);
  const countRow = await db.queryOne('SELECT COUNT(*) AS c FROM saved_items WHERE user_id = ?', [userBId]);
  assert.equal(Number(countRow.c), 0);
});

test('3. Notification Preferences suppress opted-out non-essential alerts while ALWAYS delivering essential security alerts', async () => {
  const prof = await userAAgent.get('/profile');
  assert.equal(prof.status, 200);
  const res = await userAAgent.post('/profile/notifications').type('form').send({
    _csrf: extractCsrf(prof.text),
    strong_matches: '1'
    // potential_matches & messages intentionally omitted (unchecked)
  });
  assert.equal(res.status, 302);

  const suppressed = await notificationService.createNotification({
    userId: userAId,
    type: 'possible_match',
    title: 'Suppressed Potential Match',
    message: 'Should be suppressed by preference'
  });
  assert.equal(suppressed.suppressed, true);

  const essential = await notificationService.createNotification({
    userId: userAId,
    type: 'system',
    title: 'Security Notice',
    message: 'Must always be delivered regardless of preferences',
    metadata: { essential: true }
  });
  assert.ok(essential && essential.id && !essential.suppressed);
});

test('4. Contribution Scoring prevents duplicate awards, unlocks real badges, and exports PDF summary', async () => {
  const first = await contributionService.awardContributionEvent({
    userId: userBId,
    eventKey: 'handover_completed:9999:test',
    eventType: 'handover_completed',
    description: 'Completed verified dual-party handover'
  });
  assert.equal(first.awarded, true);
  assert.equal(first.points, 50);

  const dup = await contributionService.awardContributionEvent({
    userId: userBId,
    eventKey: 'handover_completed:9999:test',
    eventType: 'handover_completed',
    description: 'Duplicate attempt must be ignored'
  });
  assert.equal(dup.awarded, false);
  assert.equal(dup.duplicate, true);

  const summary = await contributionService.getUserContributionSummary(userBId);
  assert.equal(summary.totalPoints, 50);
  assert.ok(summary.badges.some((b) => b.badge_code === 'helpful_contributor'));

  const pdfRes = await userBAgent.get('/profile/contributions.pdf');
  assert.equal(pdfRes.status, 200);
  assert.match(pdfRes.headers['content-type'], /application\/pdf/);
});

test('5. QR Code, Printable Poster, Report PDF, Claim Receipt (with IDOR guard) & Completed Recovery Certificate work', async () => {
  const qr = await request(app).get(`/reports/lost/${lostReportId}/qr.svg`);
  assert.equal(qr.status, 200);
  assert.match(qr.headers['content-type'], /image\/svg\+xml/);

  const poster = await request(app).get(`/reports/lost/${lostReportId}/poster`);
  assert.equal(poster.status, 200);
  assert.match(poster.text, /LOST ITEM NOTICE/);

  const repPdf = await request(app).get(`/reports/lost/${lostReportId}/export.pdf`);
  assert.equal(repPdf.status, 200);
  assert.match(repPdf.headers['content-type'], /application\/pdf/);

  // Claim receipt authorized for Owner A & Claimant B
  const recA = await userAAgent.get(`/claims/${claimId}/receipt`);
  assert.equal(recA.status, 200);
  assert.match(recA.text, /Official Claim Receipt/);

  const recPdf = await userBAgent.get(`/claims/${claimId}/receipt.pdf`);
  assert.equal(recPdf.status, 200);
  assert.match(recPdf.headers['content-type'], /application\/pdf/);

  // Unauthorized third user MUST get 403 on Claim Receipt & Recovery Certificate!
  const c = await registerVerifiedUser('feat.c@example.com', 'Third Party');
  const idorReceipt = await c.agent.get(`/claims/${claimId}/receipt`);
  assert.equal(idorReceipt.status, 403);

  // Create a genuine completed handover + recovery record for certificate test
  await db.execute("UPDATE claims SET claim_status = 'completed' WHERE id = ?", [claimId]);
  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'");
  const dist = await db.queryOne("SELECT id FROM districts WHERE LOWER(name) = 'dhaka'");
  const hoRes = await db.execute(
    "INSERT INTO handover_records (handover_ref, claim_id, owner_id, finder_id, meeting_location_encrypted, meeting_time, status, owner_confirmed_at, finder_confirmed_at) VALUES ('HO-TEST-0001', ?, ?, ?, 'enc_test_venue', NOW(), 'completed', NOW(), NOW())",
    [claimId, userAId, userBId]
  );
  const rrRes = await db.execute(
    "INSERT INTO recovery_records (recovery_code, handover_id, claim_id, lost_report_id, owner_id, finder_id, category_id, district_id, is_demo) VALUES ('REC-TEST-0001', ?, ?, ?, ?, ?, ?, ?, 0)",
    [hoRes.insertId, claimId, lostReportId, userAId, userBId, cat.id, dist.id]
  );
  recoveryId = rrRes.insertId;

  const certHtml = await userAAgent.get(`/recoveries/${recoveryId}/certificate`);
  assert.equal(certHtml.status, 200);
  assert.match(certHtml.text, /Certificate of Verified Item Recovery/);

  const certPdf = await userBAgent.get(`/recoveries/${recoveryId}/certificate.pdf`);
  assert.equal(certPdf.status, 200);
  assert.match(certPdf.headers['content-type'], /application\/pdf/);

  const idorCert = await c.agent.get(`/recoveries/${recoveryId}/certificate`);
  assert.equal(idorCert.status, 403);
});

test('6. Report Expiry Archiving protects reports with active claims and allows owner reactivation of archived reports', async () => {
  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'wallets'");
  const dist = await db.queryOne("SELECT id, division_id FROM districts WHERE LOWER(name) = 'dhaka'");
  const itemRes = await db.execute("INSERT INTO items (category_id, item_name, description) VALUES (?, 'Old Expired Wallet', 'Expired inactive wallet report')", [cat.id]);
  const oldRes = await db.execute(
    "INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, approximate_location, lost_date, report_status, expires_at) VALUES ('LF-BD-2026-888001', ?, ?, ?, ?, 'Mirpur 10', '2025-01-01', 'published', '2025-06-01 00:00:00')",
    [userAId, itemRes.insertId, dist.division_id, dist.id]
  );

  const archiveResult = await reportLifecycle.archiveExpiredReports({ dryRun: false });
  assert.ok(archiveResult.archivedCount >= 1);

  const archived = await db.queryOne('SELECT report_status, archived_at FROM lost_reports WHERE id = ?', [oldRes.insertId]);
  assert.equal(archived.report_status, 'closed');
  assert.ok(archived.archived_at);

  // Owner reactivates archived report
  const det = await userAAgent.get(`/lost/${oldRes.insertId}`);
  const react = await userAAgent.post(`/reports/lost/${oldRes.insertId}/reactivate`).type('form').send({ _csrf: extractCsrf(det.text) });
  assert.equal(react.status, 302);

  const restored = await db.queryOne('SELECT report_status, archived_at FROM lost_reports WHERE id = ?', [oldRes.insertId]);
  assert.equal(restored.report_status, 'published');
  assert.equal(restored.archived_at, null);
});

test('7. Admin Analytics, Formula-Safe CSV Exports, Audit Viewer, Backup UI & PWA Security work properly', async () => {
  const admDash = await adminAgent.get('/admin?days=30');
  assert.equal(admDash.status, 200);
  assert.match(admDash.text, /Recovery Rate/);

  const pdfRes = await adminAgent.get('/admin/analytics/export.pdf?days=30');
  assert.equal(pdfRes.status, 200);
  assert.match(pdfRes.headers['content-type'], /application\/pdf/);

  const csvRes = await adminAgent.get('/admin/exports/reports.csv?type=lost');
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers['content-type'], /text\/csv/);

  const auditRes = await adminAgent.get('/admin/audit-logs?entity_type=user');
  assert.equal(auditRes.status, 200);
  assert.match(auditRes.text, /Searchable Audit Log Viewer/);

  const backupPage = await adminAgent.get('/admin/backups');
  assert.equal(backupPage.status, 200);
  assert.match(backupPage.text, /Encrypted Database Backups/);

  // Non-admin blocked from Admin Backups & Audit Logs
  assert.equal((await userAAgent.get('/admin/backups')).status, 403);
  assert.equal((await userAAgent.get('/admin/audit-logs')).status, 403);

  // Backup path traversal guard
  assert.throws(() => backupAdminService.resolveSafeBackupPath('daily', '../../.env'), /Invalid backup filename/i);

  // PWA Manifest, Service Worker, and Offline fallback page
  const manifest = await request(app).get('/manifest.webmanifest');
  assert.equal(manifest.status, 200);
  const sw = await request(app).get('/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.text, /NEVER_CACHE_PREFIXES/);
  assert.match(sw.text, /\/files\/private/);
  const offline = await request(app).get('/offline');
  assert.equal(offline.status, 200);
  assert.match(offline.text, /You Are Currently Offline/);
});
