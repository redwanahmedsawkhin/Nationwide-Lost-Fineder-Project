'use strict';

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = './storage/lostfinder_integration_test.sqlite';

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');

function extractCsrf(html) {
  const metaMatch = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
  if (metaMatch) return metaMatch[1];
  const inputMatch = html.match(/name="_csrf"\s+value="([^"]+)"/i);
  return inputMatch ? inputMatch[1] : '';
}

function extractVerifyPath(html) {
  const m = html.match(/href="[^"]*(\/auth\/verify-email\?token=[0-9a-f]{64})"/i);
  return m ? m[1] : null;
}

async function verifyAndLogin(agent, email, password) {
  const inbox = await agent.get('/auth/check-inbox');
  assert.equal(inbox.status, 200);
  const verifyPath = extractVerifyPath(inbox.text);
  assert.ok(verifyPath, 'Expected single-use dev verification link on /auth/check-inbox');

  const verifyRes = await agent.get(verifyPath);
  assert.equal(verifyRes.status, 200);
  assert.match(verifyRes.text, /Email Verification Successful/i);

  const loginPage = await agent.get('/auth/login');
  const loginCsrf = extractCsrf(loginPage.text);
  const loginRes = await agent.post('/auth/login').type('form').send({
    _csrf: loginCsrf,
    email,
    password
  });
  assert.equal(loginRes.status, 302);
  assert.equal(loginRes.headers.location, '/dashboard');
}

let app;
let lostOwnerAgent;
let finderAgent;
let thirdUserAgent;
let adminAgent;
let createdLostId;
let createdFoundId;
let createdMatchId;
let createdClaimId;
let secondClaimId;
let createdHandoverId;
let dhakaDivId;
let faridpurDistId;
let mobileCatId;

test.before(async () => {
  // Clean isolated test SQLite DB before running suite
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) fs.unlinkSync(dbFile + suffix);
  }

  await seedDatabase({ client: 'sqlite', sqlitePath: dbFile, silent: true, includeDemoData: false });
  app = createApp();

  const div = await db.queryOne("SELECT id FROM divisions WHERE name = 'Dhaka'");
  const dist = await db.queryOne("SELECT id FROM districts WHERE name = 'Faridpur'");
  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'");
  dhakaDivId = div.id;
  faridpurDistId = dist.id;
  mobileCatId = cat.id;

  lostOwnerAgent = request.agent(app);
  finderAgent = request.agent(app);
  thirdUserAgent = request.agent(app);
  adminAgent = request.agent(app);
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

test('1. Public pages, health check, and guest restrictions work', async () => {
  const health = await request(app).get('/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');

  const home = await request(app).get('/');
  assert.equal(home.status, 200);
  assert.match(home.text, /Lost Something\? Let's Find It Together\./);

  // Guest cannot create reports or access admin
  const guestLostNew = await request(app).get('/lost/new');
  assert.equal(guestLostNew.status, 302);
  assert.match(guestLostNew.headers.location, /\/auth\/login/);

  const guestAdmin = await request(app).get('/admin');
  assert.equal(guestAdmin.status, 302);
});

test('2. Registration, validation, duplicate email rejection, and login/logout', async () => {
  // Register Lost Owner
  const regPage = await lostOwnerAgent.get('/auth/register');
  assert.equal(regPage.status, 200);
  const csrf1 = extractCsrf(regPage.text);

  // Invalid short password rejected
  const badReg = await lostOwnerAgent.post('/auth/register').type('form').send({
    _csrf: csrf1,
    full_name: 'A',
    email: 'not-an-email',
    password: '123',
    confirm_password: '456'
  });
  assert.equal(badReg.status, 400);

  // Valid registration for Owner -> redirects to /auth/check-inbox (mandatory email verification)
  const okReg = await lostOwnerAgent.post('/auth/register').type('form').send({
    _csrf: csrf1,
    full_name: 'Rafiq Ahmed',
    email: 'rafiq.test@lostfinder.bd',
    phone: '+8801712000001',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(okReg.status, 302);
  assert.equal(okReg.headers.location, '/auth/check-inbox');
  await verifyAndLogin(lostOwnerAgent, 'rafiq.test@lostfinder.bd', 'Password@2026!');

  // Register Finder -> verify email -> log in
  const regPage2 = await finderAgent.get('/auth/register');
  const csrf2 = extractCsrf(regPage2.text);
  const okReg2 = await finderAgent.post('/auth/register').type('form').send({
    _csrf: csrf2,
    full_name: 'Sadia Islam',
    email: 'sadia.test@lostfinder.bd',
    phone: '+8801812000002',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(okReg2.status, 302);
  assert.equal(okReg2.headers.location, '/auth/check-inbox');
  await verifyAndLogin(finderAgent, 'sadia.test@lostfinder.bd', 'Password@2026!');

  // Duplicate email rejected
  const regPageDup = await thirdUserAgent.get('/auth/register');
  const csrfDup = extractCsrf(regPageDup.text);
  const dupRes = await thirdUserAgent.post('/auth/register').type('form').send({
    _csrf: csrfDup,
    full_name: 'Duplicate User',
    email: 'rafiq.test@lostfinder.bd',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(dupRes.status, 409);

  // Register 3rd user (competing claimant / unauthorized outsider test) -> verify email -> log in
  const okReg3 = await thirdUserAgent.post('/auth/register').type('form').send({
    _csrf: csrfDup,
    full_name: 'Imran Kabir',
    email: 'imran.test@lostfinder.bd',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(okReg3.status, 302);
  assert.equal(okReg3.headers.location, '/auth/check-inbox');
  await verifyAndLogin(thirdUserAgent, 'imran.test@lostfinder.bd', 'Password@2026!');

  // Login as Admin
  const adminLoginPage = await adminAgent.get('/auth/login');
  const adminCsrf = extractCsrf(adminLoginPage.text);
  const adminLogin = await adminAgent.post('/auth/login').type('form').send({
    _csrf: adminCsrf,
    email: env.seedAdmin.email,
    password: env.seedAdmin.password
  });
  assert.equal(adminLogin.status, 302);
  assert.equal(adminLogin.headers.location, '/admin');
});

test('3. Role-based authorization & CSRF protection enforcement', async () => {
  // Regular user cannot access admin dashboard
  const userToAdmin = await lostOwnerAgent.get('/admin');
  assert.equal(userToAdmin.status, 403);

  // Admin can access admin dashboard
  const adminOk = await adminAgent.get('/admin');
  assert.equal(adminOk.status, 200);
  assert.match(adminOk.text, /Admin Command Center/);

  // Missing CSRF rejected with 403
  const noCsrf = await lostOwnerAgent.post('/profile').type('form').send({ full_name: 'Tampered' });
  assert.equal(noCsrf.status, 403);
});

test('4. Lost Report creation, Case ID generation, editing, and owner-only permissions', async () => {
  const formPage = await lostOwnerAgent.get('/lost/new');
  assert.equal(formPage.status, 200);
  const csrf = extractCsrf(formPage.text);

  // Missing required fields rejected
  const invalidPost = await lostOwnerAgent.post('/lost').field('_csrf', csrf).field('item_name', 'X');
  assert.equal(invalidPost.status, 400);

  // Reject spoofed file upload (non-image content claiming image/png)
  const spoofUpload = await lostOwnerAgent
    .post('/lost')
    .field('_csrf', csrf)
    .field('item_name', 'Spoof Test Phone')
    .field('category_id', String(mobileCatId))
    .field('description', 'Testing spoofed upload magic byte check')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(faridpurDistId))
    .field('approximate_location', 'Faridpur Bus Terminal')
    .field('lost_date', '2026-12-20')
    .attach('images', Buffer.from('NOT_A_REAL_PNG_FILE'), { filename: 'fake.png', contentType: 'image/png' });
  assert.equal(spoofUpload.status, 400);

  // Valid Lost Report creation
  const createRes = await lostOwnerAgent
    .post('/lost')
    .field('_csrf', csrf)
    .field('item_name', 'Black Samsung Galaxy A54')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Samsung')
    .field('model', 'Galaxy A54')
    .field('color', 'Black')
    .field('description', 'Lost my black Samsung Galaxy A54 phone near Faridpur Bus Terminal ticket counter.')
    .field('unique_characteristics', 'Small green sticker inside transparent case')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(faridpurDistId))
    .field('approximate_location', 'Faridpur Bus Terminal Ticket Counter')
    .field('lost_date', '2026-12-20')
    .field('lost_time', '18:30')
    .field('imei', '356938035643809');

  assert.equal(createRes.status, 302);
  const matchId = createRes.headers.location.match(/\/lost\/(\d+)/);
  assert.ok(matchId, 'Expected redirect to created lost report');
  createdLostId = Number(matchId[1]);

  // Verify Case ID format LF-BD-YYYY-XXXXXX
  const lostRow = await db.queryOne('SELECT case_id FROM lost_reports WHERE id = ?', [createdLostId]);
  assert.match(lostRow.case_id, /^LF-BD-\d{4}-\d{6}$/);

  // Another user CANNOT edit someone else's Lost Report
  const editCsrf = extractCsrf((await finderAgent.get('/dashboard')).text);
  const unauthEdit = await finderAgent.post(`/lost/${createdLostId}/edit`).type('form').send({
    _csrf: editCsrf,
    item_name: 'Hacked Name',
    category_id: String(mobileCatId),
    description: 'Attempted unauthorized edit of report',
    division_id: String(dhakaDivId),
    district_id: String(faridpurDistId),
    approximate_location: 'Faridpur',
    lost_date: '2026-12-20'
  });
  assert.equal(unauthEdit.status, 403);

  // Owner CAN edit their own report
  const ownerCsrf = extractCsrf((await lostOwnerAgent.get(`/lost/${createdLostId}/edit`)).text);
  const okEdit = await lostOwnerAgent.post(`/lost/${createdLostId}/edit`).type('form').send({
    _csrf: ownerCsrf,
    item_name: 'Black Samsung Galaxy A54 Smartphone',
    category_id: String(mobileCatId),
    brand: 'Samsung',
    model: 'Galaxy A54',
    color: 'Black',
    description: 'Lost my matte black Samsung Galaxy A54 phone near Faridpur Bus Terminal ticket counter.',
    unique_characteristics: 'Small green sticker inside transparent case',
    division_id: String(dhakaDivId),
    district_id: String(faridpurDistId),
    approximate_location: 'Faridpur Bus Terminal Ticket Counter',
    lost_date: '2026-12-20',
    lost_time: '18:30'
  });
  assert.equal(okEdit.status, 302);
});

test('5. Found Report creation, strict privacy enforcement, automatic matching & notifications', async () => {
  const formPage = await finderAgent.get('/found/new');
  const csrf = extractCsrf(formPage.text);

  const createFound = await finderAgent
    .post('/found')
    .field('_csrf', csrf)
    .field('item_name', 'Samsung Galaxy A54 Phone')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Samsung')
    .field('model', 'Galaxy A54')
    .field('color', 'Black')
    .field('description', 'Found a black Samsung smartphone near Faridpur Bus Terminal waiting area.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(faridpurDistId))
    .field('approximate_location', 'Faridpur Bus Terminal Waiting Area')
    .field('found_date', '2026-12-20')
    .field('found_time', '19:10')
    .field('hidden_characteristics', 'TOPSECRET_SCRATCH_XYZ99')
    .field('serial_or_imei', 'SECRET_IMEI_998877')
    .field('vq_question_1', 'What color sticker is inside the back cover?')
    .field('vq_answer_1', 'TOPSECRET_GREEN_STICKER');

  assert.equal(createFound.status, 302);
  const m = createFound.headers.location.match(/\/found\/(\d+)/);
  assert.ok(m);
  createdFoundId = Number(m[1]);

  // PRIVACY CHECK: Public guest & other users MUST NEVER see hidden characteristics, expected answer, or finder email/phone!
  const publicView = await request(app).get(`/found/${createdFoundId}`);
  assert.equal(publicView.status, 200);
  assert.doesNotMatch(publicView.text, /TOPSECRET_SCRATCH_XYZ99/);
  assert.doesNotMatch(publicView.text, /SECRET_IMEI_998877/);
  assert.doesNotMatch(publicView.text, /TOPSECRET_GREEN_STICKER/);
  assert.doesNotMatch(publicView.text, /sadia\.test@lostfinder\.bd/);
  assert.doesNotMatch(publicView.text, /8801812000002/);

  // AUTOMATIC MATCH CHECK: Match record must have been computed automatically
  const matchRow = await db.queryOne(
    'SELECT * FROM matches WHERE lost_report_id = ? AND found_report_id = ?',
    [createdLostId, createdFoundId]
  );
  assert.ok(matchRow, 'Automatic match should be created between Lost and Found report');
  assert.ok(Number(matchRow.match_score) >= 70, `Expected strong match score >= 70, got ${matchRow.match_score}`);
  createdMatchId = matchRow.id;

  // NOTIFICATION CHECK: Both parties should have received possible_match notifications
  const notifs = await db.query("SELECT * FROM notifications WHERE type = 'possible_match'");
  assert.ok(notifs[0].length >= 2, 'Expected possible_match notifications for both users');
});

test('6. Search, filtering, Bangladesh dependent locations API, and AI Smart Report Assistant', async () => {
  const searchRes = await request(app).get(`/api/v1/search?q=Samsung&district_id=${faridpurDistId}`);
  assert.equal(searchRes.status, 200);
  assert.ok(searchRes.body.items.length >= 2);
  // Ensure private fields never leak in JSON search API
  const serialized = JSON.stringify(searchRes.body);
  assert.doesNotMatch(serialized, /TOPSECRET/);
  assert.doesNotMatch(serialized, /sadia\.test@lostfinder\.bd/);

  const divs = await request(app).get('/api/v1/locations/divisions');
  assert.equal(divs.body.data.length, 8);

  const dists = await request(app).get('/api/v1/locations/districts');
  assert.equal(dists.body.data.length, 64);

  const aiCsrf = extractCsrf((await lostOwnerAgent.get('/dashboard')).text);
  const aiRes = await lostOwnerAgent
    .post('/api/v1/ai/parse-report')
    .set('X-CSRF-Token', aiCsrf)
    .send({ text: 'I lost a black Samsung phone near Faridpur Bus Terminal yesterday evening.' });
  assert.equal(aiRes.status, 200);
  assert.equal(aiRes.body.extracted.brand, 'Samsung');
  assert.equal(aiRes.body.extracted.color, 'Black');
  assert.equal(aiRes.body.extracted.district_name, 'Faridpur');
  assert.equal(aiRes.body.requiresUserReview, true);
});

test('7. Ownership claims, private answer hiding, multiple claimants dispute, approval, chat & handover', async () => {
  // Fetch claim form as Lost Owner
  const claimPage = await lostOwnerAgent.get(`/claims/new/${createdFoundId}?match_id=${createdMatchId}`);
  assert.equal(claimPage.status, 200);
  // Expected answer MUST NOT appear on claim form
  assert.doesNotMatch(claimPage.text, /TOPSECRET_GREEN_STICKER/);

  const qRow = await db.queryOne('SELECT id FROM verification_questions WHERE found_report_id = ?', [createdFoundId]);
  const ownerCsrf = extractCsrf(claimPage.text);

  // Submit Claim #1 (true owner)
  const claimRes = await lostOwnerAgent
    .post(`/claims/new/${createdFoundId}`)
    .field('_csrf', ownerCsrf)
    .field('lost_report_id', String(createdLostId))
    .field('match_id', String(createdMatchId))
    .field('ownership_statement', 'This is my Samsung Galaxy A54 lost at Faridpur Bus Terminal ticket counter.')
    .field(`answer_${qRow.id}`, 'Green sticker')
    .field('serial_or_imei_submitted', '356938035643809');
  assert.equal(claimRes.status, 302);
  createdClaimId = Number(claimRes.headers.location.match(/\/claims\/(\d+)/)[1]);

  // Claim #1 view for claimant MUST NOT reveal expected finder answer
  const claimantView = await lostOwnerAgent.get(`/claims/${createdClaimId}`);
  assert.equal(claimantView.status, 200);
  assert.doesNotMatch(claimantView.text, /TOPSECRET_GREEN_STICKER/);

  // Unauthorized 3rd user CANNOT view Claim #1
  const outsiderClaimView = await thirdUserAgent.get(`/claims/${createdClaimId}`);
  assert.equal(outsiderClaimView.status, 403);

  // Competing Claim #2 by 3rd user triggers multi-claimant DISPUTED status!
  const claimPage2 = await thirdUserAgent.get(`/claims/new/${createdFoundId}`);
  const csrf3 = extractCsrf(claimPage2.text);
  const claimRes2 = await thirdUserAgent
    .post(`/claims/new/${createdFoundId}`)
    .field('_csrf', csrf3)
    .field('ownership_statement', 'I also think this Samsung phone might be mine from Faridpur.')
    .field(`answer_${qRow.id}`, 'Red sticker');
  assert.equal(claimRes2.status, 302);
  secondClaimId = Number(claimRes2.headers.location.match(/\/claims\/(\d+)/)[1]);

  const claim2Row = await db.queryOne('SELECT claim_status, is_disputed FROM claims WHERE id = ?', [secondClaimId]);
  assert.equal(claim2Row.claim_status, 'disputed');
  assert.equal(claim2Row.is_disputed, 1);

  // Finder sees private expected answer on Claim #1
  const finderClaimView = await finderAgent.get(`/claims/${createdClaimId}`);
  assert.equal(finderClaimView.status, 200);
  assert.match(finderClaimView.text, /TOPSECRET_GREEN_STICKER/);

  // Admin resolves dispute by rejecting Claim #2 and approving Claim #1
  const adminCsrf = extractCsrf((await adminAgent.get(`/claims/${createdClaimId}`)).text);
  const reject2 = await adminAgent.post(`/claims/${secondClaimId}/review`).type('form').send({
    _csrf: adminCsrf,
    decision: 'rejected',
    reviewer_notes: 'Wrong verification answer.'
  });
  assert.equal(reject2.status, 302);

  const approve1 = await adminAgent.post(`/claims/${createdClaimId}/review`).type('form').send({
    _csrf: adminCsrf,
    decision: 'approved',
    reviewer_notes: 'Verified green sticker and IMEI match.'
  });
  assert.equal(approve1.status, 302);

  // Conversation was created automatically; 3rd user CANNOT access it!
  const conv = await db.queryOne('SELECT id FROM conversations WHERE claim_id = ?', [createdClaimId]);
  assert.ok(conv, 'Conversation should be created upon claim approval');
  const outsiderChat = await thirdUserAgent.get(`/chat/${conv.id}`);
  assert.equal(outsiderChat.status, 403);

  // Authorized owner CAN send message in chat
  const ownerChatCsrf = extractCsrf((await lostOwnerAgent.get(`/chat/${conv.id}`)).text);
  const msgRes = await lostOwnerAgent.post(`/chat/${conv.id}/messages`).type('form').send({
    _csrf: ownerChatCsrf,
    body: 'Thank you! Can we meet at Faridpur Sadar Police Desk tomorrow at 11 AM?'
  });
  assert.equal(msgRes.status, 302);

  // Schedule Safe Handover
  const hndCsrf = extractCsrf((await lostOwnerAgent.get(`/claims/${createdClaimId}`)).text);
  const hndRes = await lostOwnerAgent.post(`/handover/claim/${createdClaimId}`).type('form').send({
    _csrf: hndCsrf,
    meeting_location: 'Faridpur Sadar Police Helpdesk',
    meeting_time: '2026-12-28T11:00',
    notes: 'Daytime public handover'
  });
  assert.equal(hndRes.status, 302);

  const hndRow = await db.queryOne('SELECT * FROM handover_records WHERE claim_id = ?', [createdClaimId]);
  assert.ok(hndRow);
  assert.match(hndRow.handover_ref, /^HND-/);
  // Meeting location is encrypted in DB
  assert.doesNotMatch(hndRow.meeting_location_encrypted, /Faridpur Sadar Police Helpdesk/);
  createdHandoverId = hndRow.id;

  // Unauthorized 3rd user CANNOT confirm handover
  const csrf3Confirm = extractCsrf((await thirdUserAgent.get('/dashboard')).text);
  const unauthConfirm = await thirdUserAgent.post(`/handover/${createdHandoverId}/confirm`).type('form').send({
    _csrf: csrf3Confirm
  });
  assert.equal(unauthConfirm.status, 403);

  // Dual-Party Confirmation: Owner confirms -> partially_confirmed; Finder confirms -> completed + Recovery Record!
  const ownerConfirmCsrf = extractCsrf((await lostOwnerAgent.get(`/claims/${createdClaimId}`)).text);
  await lostOwnerAgent.post(`/handover/${createdHandoverId}/confirm`).type('form').send({
    _csrf: ownerConfirmCsrf,
    recovery_story: 'Recovered my phone safely at Faridpur Helpdesk!',
    share_public_story: '1'
  });
  const partialHnd = await db.queryOne('SELECT status FROM handover_records WHERE id = ?', [createdHandoverId]);
  assert.equal(partialHnd.status, 'partially_confirmed');

  const finderConfirmCsrf = extractCsrf((await finderAgent.get(`/claims/${createdClaimId}`)).text);
  await finderAgent.post(`/handover/${createdHandoverId}/confirm`).type('form').send({
    _csrf: finderConfirmCsrf,
    recovery_story: 'Glad to return the phone to its verified owner.',
    share_public_story: '1'
  });

  const finalHnd = await db.queryOne('SELECT status FROM handover_records WHERE id = ?', [createdHandoverId]);
  assert.equal(finalHnd.status, 'completed');

  const finalFound = await db.queryOne('SELECT report_status FROM found_reports WHERE id = ?', [createdFoundId]);
  const finalLost = await db.queryOne('SELECT report_status FROM lost_reports WHERE id = ?', [createdLostId]);
  assert.equal(finalFound.report_status, 'recovered');
  assert.equal(finalLost.report_status, 'recovered');

  const recRow = await db.queryOne('SELECT * FROM recovery_records WHERE handover_id = ?', [createdHandoverId]);
  assert.ok(recRow, 'Recovery record must be generated after dual-party confirmation');
  assert.match(recRow.recovery_code, /^REC-/);
});

test('8. Canonical /items/lost & /items/found routes, cross-type guard, next-redirect on register, and numeric ID safety', async () => {
  // Non-numeric ID returns 404 cleanly instead of DB NaN error
  const badId = await request(app).get('/lost/not-a-number');
  assert.equal(badId.status, 404);

  // Guest visiting /items/found/new redirects to login with next preserved
  const guestFoundNew = await request(app).get('/items/found/new');
  assert.equal(guestFoundNew.status, 302);
  assert.equal(guestFoundNew.headers.location, '/auth/login?next=%2Fitems%2Ffound%2Fnew');

  // New user registering must verify email first, then login with ?next=/items/found/new lands on /items/found/new
  const freshAgent = request.agent(app);
  const regPage = await freshAgent.get('/auth/register?next=%2Fitems%2Ffound%2Fnew');
  assert.equal(regPage.status, 200);
  const regCsrf = extractCsrf(regPage.text);
  const regRes = await freshAgent.post('/auth/register').type('form').send({
    _csrf: regCsrf,
    next: '/items/found/new',
    full_name: 'Redirect QA User',
    email: 'redirect.qa@lostfinder.bd',
    password: 'Password@2026!',
    confirm_password: 'Password@2026!'
  });
  assert.equal(regRes.status, 302);
  assert.equal(regRes.headers.location, '/auth/check-inbox');

  const freshInbox = await freshAgent.get('/auth/check-inbox');
  const freshVerifyPath = extractVerifyPath(freshInbox.text);
  assert.ok(freshVerifyPath);
  const freshVerifyRes = await freshAgent.get(freshVerifyPath);
  assert.equal(freshVerifyRes.status, 200);

  const freshLoginPage = await freshAgent.get('/auth/login?next=%2Fitems%2Ffound%2Fnew');
  const freshLoginCsrf = extractCsrf(freshLoginPage.text);
  const freshLoginRes = await freshAgent.post('/auth/login').type('form').send({
    _csrf: freshLoginCsrf,
    next: '/items/found/new',
    email: 'redirect.qa@lostfinder.bd',
    password: 'Password@2026!'
  });
  assert.equal(freshLoginRes.status, 302);
  assert.equal(freshLoginRes.headers.location, '/items/found/new');

  // Verify /items/lost/new renders Lost Item form and /items/found/new renders Found Item form
  const lostForm = await freshAgent.get('/items/lost/new');
  assert.equal(lostForm.status, 200);
  assert.match(lostForm.text, /LOST ITEM REPORT/);
  assert.match(lostForm.text, /name="expected_report_type" value="lost"/);

  const foundForm = await freshAgent.get('/items/found/new');
  assert.equal(foundForm.status, 200);
  assert.match(foundForm.text, /FOUND ITEM REPORT/);
  assert.match(foundForm.text, /name="expected_report_type" value="found"/);

  // Cross-type submission rejected (400)
  const formCsrf = extractCsrf(lostForm.text);
  const crossSubmit = await freshAgent
    .post('/items/lost')
    .field('_csrf', formCsrf)
    .field('expected_report_type', 'found')
    .field('item_name', 'Wrong Type');
  assert.equal(crossSubmit.status, 400);

  // Canonical /items/lost and /items/found listings return 200
  assert.equal((await request(app).get('/items/lost')).status, 200);
  assert.equal((await request(app).get('/items/found')).status, 200);
});
