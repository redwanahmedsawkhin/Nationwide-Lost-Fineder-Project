'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = `./storage/test_direct_claims_${process.pid}_${Date.now()}.sqlite`;
process.env.SEED_ADMIN_EMAIL = 'admin.dc.test@lostfinder.bd';
process.env.SEED_ADMIN_PASSWORD = 'AdminDcPass#2026!';
process.env.SEED_ADMIN_NAME = 'Direct Claim Test Admin';
process.env.LOCAL_AI_ENABLED = 'false';

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { runMigrations } = require('../../database/migrate');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');

let app;
let ownerAgent;
let finderAgent;
let secondClaimantAgent;
let outsiderAgent;
let adminAgent;

let lostReportId;
let secondLostReportId;
let mobileCatId;
let dhakaDivId;
let dhakaDistId;
let validJpegBuf;
const createdPrivateFiles = [];

function extractCsrf(html) {
  const m = String(html || '').match(/name="_csrf"\s+value="([^"]+)"/i) ||
            String(html || '').match(/name="csrf-token"\s+content="([^"]+)"/i);
  return m ? m[1] : '';
}

async function loginAs(agent, email, password) {
  const page = await agent.get('/auth/login');
  const csrf = extractCsrf(page.text);
  const res = await agent.post('/auth/login').type('form').send({ _csrf: csrf, email, password });
  assert.equal(res.status, 302, `Expected login redirect for ${email}`);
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
    phone: '01711009988',
    password: 'UserDcPass#2026!',
    confirm_password: 'UserDcPass#2026!'
  });
  assert.equal(res.status, 302);
  await db.execute(
    "UPDATE users SET is_email_verified = 1, email_verified_at = NOW(), user_verification_status = 'email_verified' WHERE email = ?",
    [email]
  );
  await loginAs(agent, email, 'UserDcPass#2026!');
  return agent;
}

async function createLostReport(agent, itemName) {
  const form = await agent.get('/items/lost/new');
  const csrf = extractCsrf(form.text);
  const res = await agent
    .post('/items/lost')
    .field('_csrf', csrf)
    .field('expected_report_type', 'lost')
    .field('item_name', itemName)
    .field('category_id', String(mobileCatId))
    .field('brand', 'Samsung')
    .field('model', 'Galaxy A55')
    .field('color', 'Black')
    .field('description', `Lost ${itemName} near Dhanmondi Lake bridge yesterday evening.`)
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Dhanmondi Lake Bridge')
    .field('lost_date', '2026-03-10');
  assert.equal(res.status, 302);
  return Number(res.headers.location.split('/').pop());
}

test.before(async () => {
  await runMigrations({ silent: true });
  await seedDatabase({ silent: true, includeDemoData: false });
  app = createApp();

  validJpegBuf = await sharp({
    create: { width: 80, height: 80, channels: 3, background: { r: 30, g: 64, b: 175 } }
  }).jpeg({ quality: 85 }).toBuffer();

  adminAgent = request.agent(app);
  await loginAs(adminAgent, process.env.SEED_ADMIN_EMAIL, process.env.SEED_ADMIN_PASSWORD);

  ownerAgent = await registerVerifiedUser('dc.owner@example.com', 'Lost Report Owner');
  finderAgent = await registerVerifiedUser('dc.finder@example.com', 'Helpful Finder');
  secondClaimantAgent = await registerVerifiedUser('dc.second@example.com', 'Second Claimant');
  outsiderAgent = await registerVerifiedUser('dc.outsider@example.com', 'Unrelated Outsider');

  mobileCatId = (await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'")).id;
  const dist = await db.queryOne("SELECT id, division_id FROM districts WHERE LOWER(name) = 'dhaka'");
  dhakaDistId = dist.id;
  dhakaDivId = dist.division_id;

  lostReportId = await createLostReport(ownerAgent, 'Black Samsung Galaxy A55');
  secondLostReportId = await createLostReport(ownerAgent, 'Blue Leather Wallet');
});

test.after(async () => {
  for (const fp of createdPrivateFiles) {
    try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (_) {}
  }
  await db.closeDatabase();
  const dbPath = path.resolve(__dirname, '..', '..', process.env.SQLITE_DB_PATH);
  try { if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath); } catch (_) {}
});

test('1. Lost Report detail page shows both Direct Claim buttons for non-owners and blocks self-claims', async () => {
  const nonOwnerDetail = await finderAgent.get(`/lost/${lostReportId}`);
  assert.equal(nonOwnerDetail.status, 200);
  assert.match(nonOwnerDetail.text, /I Found This Item/);
  assert.match(nonOwnerDetail.text, /This Item Belongs to Me/);
  assert.match(nonOwnerDetail.text, new RegExp(`/items/lost/${lostReportId}/claim/found`));
  assert.match(nonOwnerDetail.text, new RegExp(`/items/lost/${lostReportId}/claim/owner`));

  // Owner cannot self-claim via POST on either direct claim endpoint
  const ownerDash = await ownerAgent.get('/dashboard');
  const ownerCsrf = extractCsrf(ownerDash.text);

  const selfFound = await ownerAgent
    .post(`/items/lost/${lostReportId}/claim/found`)
    .field('_csrf', ownerCsrf)
    .field('has_item_physically', 'yes')
    .field('found_location_text', 'Dhanmondi Lake')
    .field('found_date', '2026-03-11');
  assert.equal(selfFound.status, 403);

  const selfOwner = await ownerAgent
    .post(`/items/lost/${lostReportId}/claim/owner`)
    .field('_csrf', ownerCsrf)
    .field('ownership_statement', 'Trying to self-claim my own lost report here.')
    .field('private_identifying_feature', 'Hidden scratch on the left edge');
  assert.equal(selfOwner.status, 403);
});

test('2. Quick Found Claim rejects "No" physical possession, invalid fields, and spoofed uploads with cleanup', async () => {
  const formRes = await finderAgent.get(`/items/lost/${lostReportId}/claim/found`);
  assert.equal(formRes.status, 200);
  const csrf = extractCsrf(formRes.text);

  // Answering "No" to physical possession must be rejected (400) and NOT create a false possession claim
  const privateFilesBefore = fs.existsSync(env.uploads.privateDir) ? fs.readdirSync(env.uploads.privateDir).length : 0;
  const noPossession = await finderAgent
    .post(`/items/lost/${lostReportId}/claim/found`)
    .attach('item_photo', validJpegBuf, { filename: 'sighting.jpg', contentType: 'image/jpeg' })
    .field('_csrf', csrf)
    .field('has_item_physically', 'no')
    .field('found_location_text', 'Dhanmondi Lake')
    .field('found_date', '2026-03-11');
  assert.equal(noPossession.status, 400);
  assert.match(noPossession.text, /physical possession/i);

  const privateFilesAfterNo = fs.existsSync(env.uploads.privateDir) ? fs.readdirSync(env.uploads.privateDir).length : 0;
  assert.equal(privateFilesAfterNo, privateFilesBefore, 'Rejected upload must be cleaned up immediately');

  // Spoofed upload (fake JPEG magic bytes) must be rejected (400)
  const spoofed = await finderAgent
    .post(`/items/lost/${lostReportId}/claim/found`)
    .attach('item_photo', Buffer.from('NOT_A_JPEG_FILE'), { filename: 'fake.jpg', contentType: 'image/jpeg' })
    .field('_csrf', csrf)
    .field('has_item_physically', 'yes')
    .field('found_location_text', 'Dhanmondi Lake')
    .field('found_date', '2026-03-11');
  assert.equal(spoofed.status, 400);
});

test('3. Quick Found Claim (FOUND_BY_CLAIMANT) creates direct claim, notifies owner, protects private photo, enforces duplicate guard & allows 2nd claimant', async () => {
  const formRes = await finderAgent.get(`/items/lost/${lostReportId}/claim/found`);
  const csrf = extractCsrf(formRes.text);

  const createRes = await finderAgent
    .post(`/items/lost/${lostReportId}/claim/found`)
    .attach('item_photo', validJpegBuf, { filename: 'found-phone.jpg', contentType: 'image/jpeg' })
    .field('_csrf', csrf)
    .field('has_item_physically', 'yes')
    .field('found_location_text', 'Near Dhanmondi Lake Bench 4')
    .field('found_date', '2026-03-11')
    .field('claimant_message', 'I found this phone and kept it safe for you.');
  assert.equal(createRes.status, 302);
  const claimId = Number(createRes.headers.location.split('/').pop());

  // Verify DB state: linked directly to lost_report_id with found_report_id = NULL
  const claim = await db.queryOne('SELECT * FROM claims WHERE id = ?', [claimId]);
  assert.equal(claim.claim_type, 'FOUND_BY_CLAIMANT');
  assert.equal(claim.claim_status, 'pending');
  assert.equal(claim.found_report_id, null);
  assert.equal(Number(claim.lost_report_id), lostReportId);
  assert.equal(Number(claim.has_item_physically), 1);

  // Verify notification delivered to Lost Report owner
  const ownerRow = await db.queryOne("SELECT id FROM users WHERE email = 'dc.owner@example.com'");
  const notif = await db.queryOne("SELECT * FROM notifications WHERE user_id = ? AND type = 'new_claim' ORDER BY id DESC LIMIT 1", [ownerRow.id]);
  assert.ok(notif && notif.link_url === `/claims/${claimId}`);

  // Verify private evidence access control (owner & claimant allowed; outsider gets 403!)
  const ev = await db.queryOne('SELECT * FROM ownership_evidence WHERE claim_id = ?', [claimId]);
  assert.ok(ev);
  createdPrivateFiles.push(path.join(env.uploads.privateDir, ev.filename));

  assert.equal((await ownerAgent.get(`/files/private/evidence/${ev.id}`)).status, 200);
  assert.equal((await finderAgent.get(`/files/private/evidence/${ev.id}`)).status, 200);
  assert.equal((await outsiderAgent.get(`/files/private/evidence/${ev.id}`)).status, 403);

  // Outsider gets 403 viewing claim detail or performing actions
  assert.equal((await outsiderAgent.get(`/claims/${claimId}`)).status, 403);
  const outCsrf = extractCsrf((await outsiderAgent.get('/dashboard')).text);
  assert.equal(
    (await outsiderAgent.post(`/claims/${claimId}/action`).type('form').send({ _csrf: outCsrf, action: 'accept' })).status,
    403
  );

  // Claimant cannot self-accept their own claim (403)
  const finderCsrf = extractCsrf((await finderAgent.get(`/claims/${claimId}`)).text);
  assert.equal(
    (await finderAgent.post(`/claims/${claimId}/action`).type('form').send({ _csrf: finderCsrf, action: 'accept' })).status,
    403
  );

  // Duplicate active claim by SAME user redirects to existing claim without creating a 2nd row
  const dupRes = await finderAgent
    .post(`/items/lost/${lostReportId}/claim/found`)
    .field('_csrf', finderCsrf)
    .field('has_item_physically', 'yes')
    .field('found_location_text', 'Duplicate attempt')
    .field('found_date', '2026-03-11');
  assert.equal(dupRes.status, 302);
  assert.equal(dupRes.headers.location, `/claims/${claimId}`);

  // Different 2nd claimant CAN submit a separate OWNER_CLAIM on the same Lost Report!
  const secondForm = await secondClaimantAgent.get(`/items/lost/${lostReportId}/claim/owner`);
  assert.equal(secondForm.status, 200);
  const secondRes = await secondClaimantAgent
    .post(`/items/lost/${lostReportId}/claim/owner`)
    .field('_csrf', extractCsrf(secondForm.text))
    .field('ownership_statement', 'I believe this Samsung phone is actually mine because I dropped it on the same day.')
    .field('private_identifying_feature', 'Cracked bottom-right screen protector and blue cricket sticker inside case')
    .field('claimant_message', 'Please verify my wallpaper details.');
  assert.equal(secondRes.status, 302);
  const secondClaimId = Number(secondRes.headers.location.split('/').pop());
  const secondClaim = await db.queryOne('SELECT * FROM claims WHERE id = ?', [secondClaimId]);
  assert.equal(secondClaim.claim_type, 'OWNER_CLAIM');
  assert.equal(secondClaim.claim_status, 'pending');
  assert.notEqual(secondClaim.private_identifying_feature_encrypted, 'Cracked bottom-right screen protector and blue cricket sticker inside case');

  // Owner dashboard displays both Claim Requests
  const dashRes = await ownerAgent.get('/dashboard');
  assert.equal(dashRes.status, 200);
  assert.match(dashRes.text, /Claim Requests on My Lost Reports/);
  assert.match(dashRes.text, new RegExp(claim.claim_code));
  assert.match(dashRes.text, new RegExp(secondClaim.claim_code));
});

test('4. More-info workflow, Rejection with private internal notes hidden from claimant, and Handover blocked on Rejected/Cancelled claims', async () => {
  // Get the OWNER_CLAIM submitted by secondClaimantAgent on lostReportId
  const secondUser = await db.queryOne("SELECT id FROM users WHERE email = 'dc.second@example.com'");
  const ownerClaim = await db.queryOne(
    "SELECT * FROM claims WHERE lost_report_id = ? AND claimant_id = ? AND claim_type = 'OWNER_CLAIM'",
    [lostReportId, secondUser.id]
  );
  assert.ok(ownerClaim);

  // Owner marks UNDER_REVIEW
  let ownerCsrf = extractCsrf((await ownerAgent.get(`/claims/${ownerClaim.id}`)).text);
  const revRes = await ownerAgent
    .post(`/claims/${ownerClaim.id}/action`)
    .type('form')
    .send({ _csrf: ownerCsrf, action: 'review' });
  assert.equal(revRes.status, 302);
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [ownerClaim.id])).claim_status, 'under_review');

  // Owner requests MORE_INFO_REQUIRED
  ownerCsrf = extractCsrf((await ownerAgent.get(`/claims/${ownerClaim.id}`)).text);
  const miRes = await ownerAgent
    .post(`/claims/${ownerClaim.id}/action`)
    .type('form')
    .send({ _csrf: ownerCsrf, action: 'request_more_info', more_info_request_note: 'Please tell me the exact lock screen photo.' });
  assert.equal(miRes.status, 302);
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [ownerClaim.id])).claim_status, 'more_info_required');

  // Claimant responds -> transitions back to UNDER_REVIEW
  const claimPage = await secondClaimantAgent.get(`/claims/${ownerClaim.id}`);
  assert.equal(claimPage.status, 200);
  assert.match(claimPage.text, /Submit Requested Information/);
  const respRes = await secondClaimantAgent
    .post(`/claims/${ownerClaim.id}/respond`)
    .field('_csrf', extractCsrf(claimPage.text))
    .field('more_info_response', 'The lock screen shows a sunset photo over Coxs Bazar.');
  assert.equal(respRes.status, 302);
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [ownerClaim.id])).claim_status, 'under_review');

  // Owner rejects with rejection_reason + PRIVATE internal_notes
  ownerCsrf = extractCsrf((await ownerAgent.get(`/claims/${ownerClaim.id}`)).text);
  const rejRes = await ownerAgent
    .post(`/claims/${ownerClaim.id}/action`)
    .type('form')
    .send({
      _csrf: ownerCsrf,
      action: 'reject',
      rejection_reason: 'Lock screen description did not match my phone.',
      internal_notes: 'INTERNAL_SECRET_NOTE_777_NEVER_SHOW_CLAIMANT'
    });
  assert.equal(rejRes.status, 302);
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [ownerClaim.id])).claim_status, 'rejected');

  // Owner sees internal notes; Claimant MUST NOT see internal notes anywhere in page or notifications!
  const ownerViewAfterRej = await ownerAgent.get(`/claims/${ownerClaim.id}`);
  assert.match(ownerViewAfterRej.text, /INTERNAL_SECRET_NOTE_777_NEVER_SHOW_CLAIMANT/);

  const claimantViewAfterRej = await secondClaimantAgent.get(`/claims/${ownerClaim.id}`);
  assert.match(claimantViewAfterRej.text, /Lock screen description did not match my phone/);
  assert.doesNotMatch(claimantViewAfterRej.text, /INTERNAL_SECRET_NOTE_777_NEVER_SHOW_CLAIMANT/);

  const claimantNotifs = await db.query("SELECT message FROM notifications WHERE user_id = ?", [secondUser.id]);
  for (const n of claimantNotifs[0]) {
    assert.doesNotMatch(n.message, /INTERNAL_SECRET_NOTE_777_NEVER_SHOW_CLAIMANT/);
  }

  // Rejected claim CANNOT proceed to handover (400) and CANNOT be accepted (400)
  const hndBlocked = await ownerAgent
    .post(`/handover/claim/${ownerClaim.id}`)
    .type('form')
    .send({
      _csrf: extractCsrf(ownerViewAfterRej.text),
      meeting_location: 'Should be blocked',
      meeting_time: '2026-03-20T12:00'
    });
  assert.equal(hndBlocked.status, 400);

  const reAcceptBlocked = await ownerAgent
    .post(`/claims/${ownerClaim.id}/action`)
    .type('form')
    .send({ _csrf: extractCsrf(ownerViewAfterRej.text), action: 'accept' });
  assert.equal(reAcceptBlocked.status, 400);

  // Test Claimant Cancellation on secondLostReportId -> Cancelled claim cannot proceed to handover
  const cForm = await secondClaimantAgent.get(`/items/lost/${secondLostReportId}/claim/found`);
  const cCreate = await secondClaimantAgent
    .post(`/items/lost/${secondLostReportId}/claim/found`)
    .field('_csrf', extractCsrf(cForm.text))
    .field('has_item_physically', 'yes')
    .field('found_location_text', 'Mirpur 10')
    .field('found_date', '2026-03-11');
  const cancelClaimId = Number(cCreate.headers.location.split('/').pop());

  const cancelPage = await secondClaimantAgent.get(`/claims/${cancelClaimId}`);
  const cancelRes = await secondClaimantAgent
    .post(`/claims/${cancelClaimId}/cancel`)
    .type('form')
    .send({ _csrf: extractCsrf(cancelPage.text), cancel_reason: 'Realized it was a different wallet' });
  assert.equal(cancelRes.status, 302);
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [cancelClaimId])).claim_status, 'cancelled');

  const hndCancelBlocked = await ownerAgent
    .post(`/handover/claim/${cancelClaimId}`)
    .type('form')
    .send({
      _csrf: extractCsrf((await ownerAgent.get(`/claims/${cancelClaimId}`)).text),
      meeting_location: 'Blocked venue',
      meeting_time: '2026-03-20T12:00'
    });
  assert.equal(hndCancelBlocked.status, 400);
});

test('5. Accept -> Concurrent Handover Duplicate Protection -> Dual Confirmation -> Claim COMPLETED & Lost Report RECOVERED', async () => {
  const finderUser = await db.queryOne("SELECT id FROM users WHERE email = 'dc.finder@example.com'");
  const foundClaim = await db.queryOne(
    "SELECT * FROM claims WHERE lost_report_id = ? AND claimant_id = ? AND claim_type = 'FOUND_BY_CLAIMANT'",
    [lostReportId, finderUser.id]
  );
  assert.ok(foundClaim);

  // Owner accepts FOUND_BY_CLAIMANT claim
  const ownerPage = await ownerAgent.get(`/claims/${foundClaim.id}`);
  const acceptRes = await ownerAgent
    .post(`/claims/${foundClaim.id}/action`)
    .type('form')
    .send({ _csrf: extractCsrf(ownerPage.text), action: 'accept' });
  assert.equal(acceptRes.status, 302);

  // Acceptance MUST NOT mark claim completed or Lost Report recovered!
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [foundClaim.id])).claim_status, 'accepted');
  assert.notEqual((await db.queryOne('SELECT report_status FROM lost_reports WHERE id = ?', [lostReportId])).report_status, 'recovered');

  // Concurrent duplicate handover creation race test: fire 3 simultaneous requests -> ONLY 1 handover created!
  const hndCsrf = extractCsrf((await ownerAgent.get(`/claims/${foundClaim.id}`)).text);
  await Promise.all([1, 2, 3].map(() =>
    ownerAgent
      .post(`/handover/claim/${foundClaim.id}`)
      .type('form')
      .send({
        _csrf: hndCsrf,
        meeting_location: 'Dhanmondi Police Station Public Helpdesk',
        meeting_time: '2026-03-22T15:00',
        notes: 'Meet inside public reception'
      })
  ));

  const [handovers] = await db.query('SELECT * FROM handover_records WHERE claim_id = ?', [foundClaim.id]);
  assert.equal(handovers.length, 1, 'Exactly one handover must exist despite concurrent requests');
  const handover = handovers[0];
  assert.equal(handover.found_report_id, null);
  assert.equal(Number(handover.lost_report_id), lostReportId);

  // Step 1: Owner confirms handover -> partially_confirmed (NOT recovered yet!)
  const ownerConfirmCsrf = extractCsrf((await ownerAgent.get(`/claims/${foundClaim.id}`)).text);
  await ownerAgent
    .post(`/handover/${handover.id}/confirm`)
    .type('form')
    .send({ _csrf: ownerConfirmCsrf, recovery_story: 'Got my phone back safely!' });

  assert.equal((await db.queryOne('SELECT status FROM handover_records WHERE id = ?', [handover.id])).status, 'partially_confirmed');
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [foundClaim.id])).claim_status, 'accepted');
  assert.notEqual((await db.queryOne('SELECT report_status FROM lost_reports WHERE id = ?', [lostReportId])).report_status, 'recovered');

  // Step 2: Finder confirms handover -> handover COMPLETED, claim COMPLETED, Lost Report RECOVERED, Recovery Record created!
  const finderConfirmCsrf = extractCsrf((await finderAgent.get(`/claims/${foundClaim.id}`)).text);
  await finderAgent
    .post(`/handover/${handover.id}/confirm`)
    .type('form')
    .send({ _csrf: finderConfirmCsrf, recovery_story: 'Happy to return the phone!' });

  assert.equal((await db.queryOne('SELECT status FROM handover_records WHERE id = ?', [handover.id])).status, 'completed');
  assert.equal((await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [foundClaim.id])).claim_status, 'completed');
  assert.equal((await db.queryOne('SELECT report_status FROM lost_reports WHERE id = ?', [lostReportId])).report_status, 'recovered');

  const rec = await db.queryOne('SELECT * FROM recovery_records WHERE handover_id = ?', [handover.id]);
  assert.ok(rec && rec.recovery_code.startsWith('REC-'));
  assert.equal(rec.found_report_id, null);
  assert.equal(Number(rec.lost_report_id), lostReportId);

  // Verify complete claim_status_history recorded pending -> accepted -> completed
  const [history] = await db.query('SELECT to_status FROM claim_status_history WHERE claim_id = ? ORDER BY id ASC', [foundClaim.id]);
  assert.deepEqual(history.map((h) => h.to_status), ['pending', 'accepted', 'completed']);
});
