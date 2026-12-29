'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.DEMO_MODE = 'true';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = `./storage/test_demo_notif_${process.pid}_${Date.now()}.sqlite`;
process.env.SEED_ADMIN_EMAIL = 'admin.dn.test@lostfinder.bd';
process.env.SEED_ADMIN_PASSWORD = 'AdminDnPass#2026!';
process.env.SEED_ADMIN_NAME = 'Demo Notif Admin';
process.env.LOCAL_AI_ENABLED = 'true';

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { runMigrations } = require('../../database/migrate');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');
const matchingService = require('../../src/services/matchingService');
const demoEnv = require('../../src/services/demoEnvironmentService');
const modelManager = require('../../src/services/ai/modelManager');
const { jobQueue } = require('../../src/services/ai/jobQueueService');

let app;
let realOwnerAgent;
let realFinderAgent;
let adminAgent;
let mobileCatId;
let dhakaDivId;
let dhakaDistId;
let realLostId;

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
    password: 'RealUserPass#2026!',
    confirm_password: 'RealUserPass#2026!'
  });
  assert.equal(res.status, 302);
  await db.execute(
    "UPDATE users SET is_email_verified = 1, email_verified_at = NOW(), user_verification_status = 'email_verified' WHERE email = ?",
    [email]
  );
  await loginAs(agent, email, 'RealUserPass#2026!');
  return agent;
}

test.before(async () => {
  await runMigrations({ silent: true });
  await seedDatabase({ silent: true, includeDemoData: false });
  app = createApp();

  adminAgent = request.agent(app);
  await loginAs(adminAgent, process.env.SEED_ADMIN_EMAIL, process.env.SEED_ADMIN_PASSWORD);

  realOwnerAgent = await registerVerifiedUser('real.owner@example.com', 'Real Lost Owner');
  realFinderAgent = await registerVerifiedUser('real.finder@example.com', 'Real Found Reporter');

  mobileCatId = (await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'")).id;
  const dist = await db.queryOne("SELECT id, division_id FROM districts WHERE LOWER(name) = 'dhaka'");
  dhakaDistId = dist.id;
  dhakaDivId = dist.division_id;
});

test.after(async () => {
  await jobQueue.stop();
  await modelManager.unloadAllModels();
  await db.closeDatabase();
  const dbPath = path.resolve(__dirname, '..', '..', process.env.SQLITE_DB_PATH);
  try { if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath); } catch (_) {}
});

test('1. Match classification thresholds classify Strong (90+), Possible (75-89), Low (50-74), and Below (<50) accurately', () => {
  assert.equal(matchingService.classifyMatchScore(95).key, 'strong_match');
  assert.equal(matchingService.classifyMatchScore(95).shouldNotify, true);
  assert.equal(matchingService.classifyMatchScore(82).key, 'possible_match');
  assert.equal(matchingService.classifyMatchScore(82).shouldNotify, true);
  assert.equal(matchingService.classifyMatchScore(62).key, 'low_confidence');
  assert.equal(matchingService.classifyMatchScore(62).shouldNotify, true);
  assert.equal(matchingService.classifyMatchScore(44).key, 'below_threshold');
  assert.equal(matchingService.classifyMatchScore(44).shouldNotify, false);
});

test('2. Automatic Lost->Found & Found->Lost matching notifies BOTH users, prevents duplicate notifications on unchanged re-runs, and persists notifications across logout/login', async () => {
  // Real Owner creates Lost Report
  const lForm = await realOwnerAgent.get('/items/lost/new');
  const lRes = await realOwnerAgent
    .post('/items/lost')
    .field('_csrf', extractCsrf(lForm.text))
    .field('expected_report_type', 'lost')
    .field('item_name', 'Black Samsung Galaxy S24 Phone')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Samsung')
    .field('model', 'Galaxy S24')
    .field('color', 'Black')
    .field('description', 'Lost my black Samsung Galaxy S24 near Dhanmondi Lake bridge yesterday evening.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Dhanmondi Lake Bridge')
    .field('lost_date', '2026-03-14');
  assert.equal(lRes.status, 302);
  realLostId = Number(lRes.headers.location.split('/').pop());

  // Real Finder creates matching Found Report -> triggers automatic Found->Lost matching & notifications to BOTH parties
  const fForm = await realFinderAgent.get('/items/found/new');
  const fRes = await realFinderAgent
    .post('/items/found')
    .field('_csrf', extractCsrf(fForm.text))
    .field('expected_report_type', 'found')
    .field('item_name', 'Black Samsung Galaxy S24 Smartphone')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Samsung')
    .field('model', 'Galaxy S24')
    .field('color', 'Black')
    .field('description', 'Found a black Samsung Galaxy S24 phone near Dhanmondi Lake bridge.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Dhanmondi Lake Bridge')
    .field('found_date', '2026-03-14');
  assert.equal(fRes.status, 302);
  const foundId = Number(fRes.headers.location.split('/').pop());

  const ownerRow = await db.queryOne("SELECT id FROM users WHERE email = 'real.owner@example.com'");
  const finderRow = await db.queryOne("SELECT id FROM users WHERE email = 'real.finder@example.com'");

  const match = await db.queryOne('SELECT * FROM matches WHERE lost_report_id = ? AND found_report_id = ?', [realLostId, foundId]);
  assert.ok(match, 'Match must be automatically created');
  assert.ok(match.notified_at, 'Match notified_at must be stamped');
  assert.ok(match.last_notified_hash, 'Match last_notified_hash must be stamped');

  const ownerNotifsBefore = Number((await db.queryOne("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND type = 'possible_match'", [ownerRow.id])).c);
  const finderNotifsBefore = Number((await db.queryOne("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND type = 'possible_match'", [finderRow.id])).c);
  assert.equal(ownerNotifsBefore, 1, 'Lost owner must receive 1 match notification');
  assert.equal(finderNotifsBefore, 1, 'Found reporter must receive 1 match notification');

  // Re-run matching 3 times on unchanged reports + Admin reprocess -> ZERO duplicate notifications!
  await matchingService.evaluateMatchesForReport('lost', realLostId, { notify: true });
  await matchingService.evaluateMatchesForReport('found', foundId, { notify: true });
  await matchingService.reprocessAllActiveMatches({ limit: 50, notify: true });

  const ownerNotifsAfter = Number((await db.queryOne("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND type = 'possible_match'", [ownerRow.id])).c);
  const finderNotifsAfter = Number((await db.queryOne("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND type = 'possible_match'", [finderRow.id])).c);
  assert.equal(ownerNotifsAfter, 1, 'Duplicate notification must be prevented for unchanged report pair (owner)');
  assert.equal(finderNotifsAfter, 1, 'Duplicate notification must be prevented for unchanged report pair (finder)');

  // Persistent notifications survive logout and fresh login!
  const dashHtml = (await realOwnerAgent.get('/dashboard')).text;
  await realOwnerAgent.post('/auth/logout').type('form').send({ _csrf: extractCsrf(dashHtml) });
  await loginAs(realOwnerAgent, 'real.owner@example.com', 'RealUserPass#2026!');

  const notifPage = await realOwnerAgent.get('/notifications');
  assert.equal(notifPage.status, 200);
  assert.match(notifPage.text, /Match/i);

  // Match Suggestions page displays classification badges & AI insights page works for Admin
  const matchesPage = await realOwnerAgent.get('/matches');
  assert.equal(matchesPage.status, 200);
  assert.match(matchesPage.text, /AI Match Suggestions/i);

  const adminAiPage = await adminAgent.get('/admin/ai');
  assert.equal(adminAiPage.status, 200);
  assert.match(adminAiPage.text, /AI Match Insights &amp; Explainability/);
});

test('3. Demo seed is idempotent, UI has ZERO visible demo labels, and Demo reset preserves 100% of real data', async () => {
  // First seed (without heavy visual indexing inside unit test to stay fast, text AI still runs!)
  const first = await demoEnv.seedExamDemo({ silent: true, runAiMatching: false });
  assert.equal(first.usersCreated, 7);
  assert.equal(first.reportsCreated, 20);
  assert.equal(first.claimsCreated, 2);

  // Second seed must create 0 duplicates (idempotent)
  const second = await demoEnv.seedExamDemo({ silent: true, runAiMatching: false });
  assert.equal(second.usersCreated, 0);
  assert.equal(second.reportsCreated, 0);
  assert.equal(second.claimsCreated, 0);

  // Public & user pages must have ZERO visible DEMO / DEMO DATA / DEMO USER / SAMPLE / TEST ACCOUNT / Internal Demo / LF-DEMO labels
  const forbiddenUiLabels = /\b(DEMO DATA|DEMO USER|DEMO CENTER|INTERNAL DEMO|DEMO SAMPLE|TEST ACCOUNT|LF-DEMO-|CLM-DEMO-|Fictional Demo)\b/i;

  const homePage = await request(app).get('/');
  assert.equal(homePage.status, 200);
  assert.doesNotMatch(homePage.text, forbiddenUiLabels);
  assert.doesNotMatch(homePage.text, /href="\/demo"/i);

  const lostList = await request(app).get('/items/lost');
  assert.equal(lostList.status, 200);
  assert.doesNotMatch(lostList.text, forbiddenUiLabels);

  const foundList = await request(app).get('/items/found');
  assert.equal(foundList.status, 200);
  assert.doesNotMatch(foundList.text, forbiddenUiLabels);

  const apiSearch = await request(app).get('/api/v1/search?type=lost');
  assert.equal(apiSearch.status, 200);
  assert.ok(apiSearch.body.items.every((item) => item.is_demo === undefined), 'Public API must not leak internal is_demo flag');

  // /demo is admin-only (redirects guests to login) and renders cleanly for Admin without DEMO badges
  const demoGuest = await request(app).get('/demo');
  assert.equal(demoGuest.status, 302);
  const demoAdmin = await adminAgent.get('/demo');
  assert.equal(demoAdmin.status, 200);
  assert.doesNotMatch(demoAdmin.text, forbiddenUiLabels);

  // Admin Users list must NOT show "Internal Demo" badge
  const adminUsers = await adminAgent.get('/admin/users');
  assert.equal(adminUsers.status, 200);
  assert.doesNotMatch(adminUsers.text, /Internal Demo/i);

  // Demo reset removes ALL demo exam records while leaving real users & realLostId 100% intact!
  const reset = await demoEnv.resetExamDemo({ silent: true });
  assert.equal(reset.removedUsers, 7);
  assert.equal(reset.removedLost, 11);
  assert.equal(reset.removedFound, 9);
  assert.equal(reset.removedClaims, 2);

  const realOwnerStillExists = await db.queryOne("SELECT id FROM users WHERE email = 'real.owner@example.com' AND deleted_at IS NULL");
  const realLostStillExists = await db.queryOne('SELECT id FROM lost_reports WHERE id = ? AND deleted_at IS NULL', [realLostId]);
  assert.ok(realOwnerStillExists, 'Real user MUST NOT be deleted by demo:reset');
  assert.ok(realLostStillExists, 'Real Lost Report MUST NOT be deleted by demo:reset');
});

test('4. Production mode strictly disables Demo Mode (/demo returns 404, demo logins return 403, and seed/reset throw)', async () => {
  // Seed demo accounts first while still in test mode so we can prove production blocks logging into them
  await demoEnv.seedExamDemo({ silent: true, runAiMatching: false });

  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(env.isDemoModeEnabled(), false);

    const demoBlocked = await adminAgent.get('/demo');
    assert.equal(demoBlocked.status, 404);

    // Attempt to log in as a seeded demo account while NODE_ENV=production -> MUST be blocked (403)
    const demoAgent = request.agent(app);
    const loginPage = await demoAgent.get('/auth/login');
    const csrf = extractCsrf(loginPage.text);
    const loginRes = await demoAgent
      .post('/auth/login')
      .type('form')
      .send({
        _csrf: csrf,
        email: 'admin@demo.lostfinder.local',
        password: demoEnv.DEMO_DEFAULT_PASSWORD
      });
    assert.equal(loginRes.status, 403);
    assert.match(loginRes.text, /Demo accounts are disabled in production/i);

    // Ensure no session was granted
    const adminAttempt = await demoAgent.get('/admin');
    assert.equal(adminAttempt.status, 302);

    await assert.rejects(() => demoEnv.seedExamDemo({ silent: true }), /prohibited in NODE_ENV=production/i);
    await assert.rejects(() => demoEnv.resetExamDemo({ silent: true }), /prohibited in NODE_ENV=production/i);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    await demoEnv.resetExamDemo({ silent: true });
  }
});
