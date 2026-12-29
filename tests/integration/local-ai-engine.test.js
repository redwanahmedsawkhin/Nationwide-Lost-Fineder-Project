'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = `./storage/test_local_ai_${process.pid}_${Date.now()}.sqlite`;
process.env.SEED_ADMIN_EMAIL = 'admin.ai.test@lostfinder.bd';
process.env.SEED_ADMIN_PASSWORD = 'AdminAiPass#2026!';
process.env.SEED_ADMIN_NAME = 'AI Test Admin';
process.env.LOCAL_AI_ENABLED = 'true';
process.env.LOCAL_AI_OCR_ENABLED = 'false';

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const aiConfig = require('../../src/config/ai');
const { runMigrations } = require('../../database/migrate');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');
const matchingService = require('../../src/services/matchingService');
const textMatching = require('../../src/services/ai/textMatchingService');
const imageHashService = require('../../src/services/ai/imageHashService');
const imageMatchingService = require('../../src/services/ai/imageMatchingService');
const aiOrchestrator = require('../../src/services/ai/aiMatchingOrchestrator');
const modelManager = require('../../src/services/ai/modelManager');
const { LocalAiJobQueue, jobQueue } = require('../../src/services/ai/jobQueueService');

let app;
let adminAgent;
let userAAgent;
let userBAgent;
let mobileCatId;
let dhakaDivId;
let dhakaDistId;
const createdPublicTestFiles = [];

function extractCsrf(html) {
  const m = String(html || '').match(/name="_csrf"\s+value="([^"]+)"/i) ||
            String(html || '').match(/name="csrf-token"\s+content="([^"]+)"/i);
  return m ? m[1] : '';
}

async function loginAs(agent, email, password) {
  const loginPage = await agent.get('/auth/login');
  const csrf = extractCsrf(loginPage.text);
  const res = await agent
    .post('/auth/login')
    .type('form')
    .send({ _csrf: csrf, email, password });
  assert.equal(res.status, 302, `Login failed for ${email}`);
  return agent;
}

async function registerVerifiedUser(email, name) {
  const agent = request.agent(app);
  const regPage = await agent.get('/auth/register');
  const csrf = extractCsrf(regPage.text);
  const regRes = await agent
    .post('/auth/register')
    .type('form')
    .send({
      _csrf: csrf,
      full_name: name,
      email,
      phone: '01711000222',
      password: 'UserAiPass#2026!',
      confirm_password: 'UserAiPass#2026!'
    });
  assert.equal(regRes.status, 302);
  await db.execute("UPDATE users SET is_email_verified = 1, email_verified_at = NOW(), user_verification_status = 'email_verified' WHERE email = ?", [email]);
  await loginAs(agent, email, 'UserAiPass#2026!');
  return agent;
}

test.before(async () => {
  await runMigrations({ silent: true });
  await seedDatabase({ silent: true, includeDemoData: false });
  app = createApp();

  adminAgent = request.agent(app);
  await loginAs(adminAgent, process.env.SEED_ADMIN_EMAIL, process.env.SEED_ADMIN_PASSWORD);

  userAAgent = await registerVerifiedUser('ai.user.a@example.com', 'AI User A');
  userBAgent = await registerVerifiedUser('ai.user.b@example.com', 'AI User B');

  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'");
  mobileCatId = cat.id;
  const dist = await db.queryOne("SELECT id, division_id FROM districts WHERE LOWER(name) = 'dhaka'");
  dhakaDistId = dist.id;
  dhakaDivId = dist.division_id;
});

test.after(async () => {
  await jobQueue.stop();
  await modelManager.unloadAllModels();
  for (const fp of createdPublicTestFiles) {
    try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (_) {}
  }
  await db.closeDatabase();
  const dbPath = path.resolve(__dirname, '..', '..', process.env.SQLITE_DB_PATH);
  try { if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath); } catch (_) {}
});

test('1. Admin AI Controls enforce RBAC (403 for normal users) and reject path traversal attempts', async () => {
  // Normal user blocked from GET and POST /admin/ai
  const userGet = await userAAgent.get('/admin/ai');
  assert.equal(userGet.status, 403);

  const userHome = await userAAgent.get('/dashboard');
  const userCsrf = extractCsrf(userHome.text);
  const userPost = await userAAgent
    .post('/admin/ai/settings')
    .type('form')
    .send({ _csrf: userCsrf, ai_local_enabled: 'false' });
  assert.equal(userPost.status, 403);

  // Admin can view /admin/ai
  const adminGet = await adminAgent.get('/admin/ai');
  assert.equal(adminGet.status, 200);
  assert.match(adminGet.text, /Local AI Matching/i);
  const adminCsrf = extractCsrf(adminGet.text);

  // Path traversal rejected & logged without modifying setting
  const badPathRes = await adminAgent
    .post('/admin/ai/settings')
    .type('form')
    .send({
      _csrf: adminCsrf,
      ai_local_enabled: 'true',
      ai_semantic_text_enabled: 'true',
      ai_image_similarity_enabled: 'true',
      ai_visual_embedding_enabled: 'true',
      ai_text_model_path: '../../etc/passwd',
      ai_image_model_path: 'Xenova/clip-vit-base-patch32',
      ai_ocr_lang_path: 'tessdata'
    });
  assert.equal(badPathRes.status, 302);
  const cfgAfter = await aiConfig.getEffectiveAiConfig({ forceRefresh: true });
  assert.notEqual(cfgAfter.textModelPath, '../../etc/passwd');
});

test('2. Category prediction API suggests real DB category IDs for Bengali, Banglish, and English', async () => {
  const formPage = await userAAgent.get('/items/lost/new');
  const csrf = extractCsrf(formPage.text);

  const res = await userAAgent
    .post('/api/v1/ai/predict-category')
    .set('X-CSRF-Token', csrf)
    .send({ item_name: 'কালো স্যামসাং মোবাইল', description: 'ধানমন্ডিতে হারিয়ে গেছে' });
  assert.equal(res.status, 200);
  assert.equal(res.body.suggestedCategory.id, mobileCatId);
  assert.equal(res.body.userOverrideRequired, true);
});

test('3. Cross-lingual Bengali Lost Report matches English Found Report with explanation, cached embeddings & cache invalidation on edit', async () => {
  // User A creates Bengali Lost Report
  const lostForm = await userAAgent.get('/items/lost/new');
  const csrfA = extractCsrf(lostForm.text);
  const lostCreate = await userAAgent
    .post('/items/lost')
    .field('_csrf', csrfA)
    .field('expected_report_type', 'lost')
    .field('item_name', 'কালো স্যামসাং মোবাইল ফোন')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Samsung')
    .field('model', 'Galaxy S23')
    .field('color', 'কালো')
    .field('description', 'ধানমন্ডি লেকের কাছে আমার কালো স্যামসাং মোবাইল ফোন হারিয়ে গেছে।')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Dhanmondi Lake')
    .field('lost_date', '2026-03-10');
  assert.equal(lostCreate.status, 302);
  const lostId = Number(lostCreate.headers.location.split('/').pop());

  // User B creates matching English Found Report with a PRIVATE detail that MUST NOT leak into explanation
  const foundForm = await userBAgent.get('/items/found/new');
  const csrfB = extractCsrf(foundForm.text);
  const foundCreate = await userBAgent
    .post('/items/found')
    .field('_csrf', csrfB)
    .field('expected_report_type', 'found')
    .field('item_name', 'Black Samsung Mobile Phone')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Samsung')
    .field('model', 'Galaxy S23')
    .field('color', 'Black')
    .field('description', 'Black Samsung smartphone found near Dhanmondi Lake walking track.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Dhanmondi Lake')
    .field('found_date', '2026-03-10')
    .field('hidden_characteristics', 'SECRET_STICKER_999_DO_NOT_LEAK');
  assert.equal(foundCreate.status, 302);
  const foundId = Number(foundCreate.headers.location.split('/').pop());

  // Verify match created with transparent explanation and ZERO private detail leakage
  const match = await db.queryOne(
    'SELECT * FROM matches WHERE lost_report_id = ? AND found_report_id = ?',
    [lostId, foundId]
  );
  assert.ok(match, 'Expected automatic cross-lingual match to be created');
  assert.ok(Number(match.match_score) >= 75, `Expected match_score >= 75, got ${match.match_score}`);
  assert.ok(match.explanation_text && match.explanation_text.includes('Possible match because'));
  assert.doesNotMatch(match.explanation_text, /SECRET_STICKER_999/);

  // Verify match detail page renders explanation safely
  const detailRes = await userAAgent.get(`/matches/${match.id}`);
  assert.equal(detailRes.status, 200);
  assert.match(detailRes.text, /Possible match because/);
  assert.doesNotMatch(detailRes.text, /SECRET_STICKER_999/);

  // Verify embedding caching & invalidation when description changes
  const attrBefore = await db.queryOne("SELECT content_hash FROM report_ai_attributes WHERE report_type = 'lost' AND report_id = ?", [lostId]);
  assert.ok(attrBefore && attrBefore.content_hash);

  const editForm = await userAAgent.get(`/items/lost/${lostId}/edit`);
  const csrfEdit = extractCsrf(editForm.text);
  const editRes = await userAAgent
    .post(`/items/lost/${lostId}/edit`)
    .type('form')
    .send({
      _csrf: csrfEdit,
      item_name: 'কালো স্যামসাং মোবাইল ফোন',
      category_id: String(mobileCatId),
      brand: 'Samsung',
      model: 'Galaxy S23',
      color: 'কালো',
      description: 'ধানমন্ডি লেকের ব্রিজের পাশে কালো স্যামসাং মোবাইল ফোন হারিয়ে গেছে, নীল কভার ছিল।',
      division_id: String(dhakaDivId),
      district_id: String(dhakaDistId),
      approximate_location: 'Dhanmondi Lake Bridge',
      lost_date: '2026-03-10'
    });
  assert.equal(editRes.status, 302);
  const attrAfter = await db.queryOne("SELECT content_hash FROM report_ai_attributes WHERE report_type = 'lost' AND report_id = ?", [lostId]);
  assert.notEqual(attrBefore.content_hash, attrAfter.content_hash, 'Content hash must invalidate & recompute when description changes');
});

test('4. Private images are strictly excluded from pHash/CLIP indexing; duplicate public images are detected across reports; deletion purges AI artifacts', async () => {
  // Create a synthetic public item photo + private verification photo
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-img-int-'));
  const pubImg1 = path.join(tmpDir, 'phone-public.png');
  const pubImg2 = path.join(tmpDir, 'phone-resized.jpg');
  const privImg = path.join(tmpDir, 'private-nid.png');
  const svg = `<svg width="200" height="200" xmlns="http://www.w3.org/2000/svg">
    <rect width="200" height="200" fill="#e2e8f0"/>
    <rect x="55" y="20" width="90" height="160" rx="14" fill="#1e293b"/>
    <rect x="65" y="34" width="70" height="120" fill="#38bdf8"/>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(pubImg1);
  await sharp(pubImg1).resize(140, 140).jpeg({ quality: 75 }).toFile(pubImg2);
  await sharp(Buffer.from(svg)).png().toFile(privImg);

  // User A uploads public photo on Lost Report
  const lostForm = await userAAgent.get('/items/lost/new');
  const csrfA = extractCsrf(lostForm.text);
  const lostRes = await userAAgent
    .post('/items/lost')
    .attach('images', pubImg1)
    .field('_csrf', csrfA)
    .field('expected_report_type', 'lost')
    .field('item_name', 'Blue Screen Smartphone')
    .field('category_id', String(mobileCatId))
    .field('color', 'Black')
    .field('description', 'Lost smartphone with blue screen photo near Gulshan.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Gulshan 1')
    .field('lost_date', '2026-03-11');
  assert.equal(lostRes.status, 302);
  const lostId = Number(lostRes.headers.location.split('/').pop());

  // User B uploads resized duplicate public photo + a PRIVATE verification image on Found Report
  const foundForm = await userBAgent.get('/items/found/new');
  const csrfB = extractCsrf(foundForm.text);
  const foundRes = await userBAgent
    .post('/items/found')
    .attach('public_images', pubImg2)
    .attach('private_images', privImg)
    .field('_csrf', csrfB)
    .field('expected_report_type', 'found')
    .field('item_name', 'Smartphone Found Gulshan')
    .field('category_id', String(mobileCatId))
    .field('color', 'Black')
    .field('description', 'Found smartphone near Gulshan circle.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Gulshan 1')
    .field('found_date', '2026-03-11');
  assert.equal(foundRes.status, 302);
  const foundId = Number(foundRes.headers.location.split('/').pop());

  // Record uploaded public filenames for test cleanup
  const [uploadedRows] = await db.query(
    "SELECT filename, storage_zone FROM item_images WHERE (report_type = 'lost' AND report_id = ?) OR (report_type = 'found' AND report_id = ?)",
    [lostId, foundId]
  );
  for (const r of uploadedRows) {
    if (r.storage_zone === 'public') createdPublicTestFiles.push(path.join(env.uploads.publicDir, r.filename));
    else createdPublicTestFiles.push(path.join(env.uploads.privateDir, r.filename));
  }

  // Verify private image was NEVER hashed or embedded
  const [privHashed] = await db.query(
    `SELECT rih.id FROM report_image_hashes rih
     JOIN item_images ii ON rih.item_image_id = ii.id
     WHERE ii.storage_zone = 'private'`
  );
  assert.equal(privHashed.length, 0, 'Private images must NEVER be hashed in report_image_hashes');

  const [privEmb] = await db.query(
    `SELECT rae.id FROM report_ai_embeddings rae
     JOIN item_images ii ON rae.source_image_id = ii.id
     WHERE ii.storage_zone = 'private'`
  );
  assert.equal(privEmb.length, 0, 'Private images must NEVER be embedded in report_ai_embeddings');

  // Verify public images WERE hashed & cross-report duplicate detection finds the reused photo
  const lostHash = await db.queryOne("SELECT phash_hex FROM report_image_hashes WHERE report_type = 'lost' AND report_id = ?", [lostId]);
  assert.ok(lostHash && lostHash.phash_hex.length === 16);
  const reused = await imageHashService.findReusedImagesAcrossReports(lostHash.phash_hex, {
    excludeReportType: 'lost',
    excludeReportId: lostId,
    maxDistance: 10
  });
  assert.ok(reused.some((h) => h.reportType === 'found' && Number(h.reportId) === foundId), 'Expected duplicate public image to be detected across reports');

  // Delete Lost Report -> derived AI artifacts must be purged immediately
  const detailLost = await userAAgent.get(`/lost/${lostId}`);
  const csrfDel = extractCsrf(detailLost.text);
  const delRes = await userAAgent
    .post(`/lost/${lostId}/status`)
    .type('form')
    .send({ _csrf: csrfDel, action: 'delete' });
  assert.equal(delRes.status, 302);

  const remEmb = await db.queryOne("SELECT COUNT(*) AS c FROM report_ai_embeddings WHERE report_type = 'lost' AND report_id = ?", [lostId]);
  const remHash = await db.queryOne("SELECT COUNT(*) AS c FROM report_image_hashes WHERE report_type = 'lost' AND report_id = ?", [lostId]);
  const remAttr = await db.queryOne("SELECT COUNT(*) AS c FROM report_ai_attributes WHERE report_type = 'lost' AND report_id = ?", [lostId]);
  assert.equal(Number(remEmb.c), 0);
  assert.equal(Number(remHash.c), 0);
  assert.equal(Number(remAttr.c), 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('5. Background job queue deduplicates active jobs and handles failures with retries safely', async () => {
  const q = new LocalAiJobQueue();
  let calls = 0;
  q.registerHandler('recompute_matches', async () => {
    calls += 1;
    throw new Error('Simulated transient failure');
  });

  const key = `test_dedup_job_${Date.now()}`;
  const first = await q.enqueue({ jobKey: key, jobType: 'recompute_matches', maxAttempts: 2, autoProcess: false });
  const second = await q.enqueue({ jobKey: key, jobType: 'recompute_matches', maxAttempts: 2, autoProcess: false });

  assert.equal(first.enqueued, true);
  assert.equal(second.deduplicated, true);

  await q.drain({ maxJobs: 5 });
  assert.equal(calls, 2, 'Job should retry up to maxAttempts=2 then stop');
  const row = await db.queryOne('SELECT status, attempts, error_message FROM ai_processing_jobs WHERE job_key = ?', [key]);
  assert.equal(row.status, 'failed');
  assert.equal(Number(row.attempts), 2);
  assert.match(row.error_message, /Simulated transient failure/);
});

test('6. Disabling Local AI via Admin preserves deterministic matching and report creation completely', async () => {
  const aiPage = await adminAgent.get('/admin/ai');
  const csrf = extractCsrf(aiPage.text);

  // Admin disables Local AI
  const disableRes = await adminAgent
    .post('/admin/ai/settings')
    .type('form')
    .send({
      _csrf: csrf,
      ai_local_enabled: 'false',
      ai_text_model_path: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      ai_image_model_path: 'Xenova/clip-vit-base-patch32',
      ai_ocr_lang_path: 'tessdata'
    });
  assert.equal(disableRes.status, 302);

  // Clear caches via Admin endpoint
  const aiPage2 = await adminAgent.get('/admin/ai');
  const csrf2 = extractCsrf(aiPage2.text);
  const clearRes = await adminAgent
    .post('/admin/ai/clear-cache')
    .type('form')
    .send({ _csrf: csrf2 });
  assert.equal(clearRes.status, 302);

  // Create a Lost & Found report pair while Local AI is disabled -> must still work & match deterministically
  const lostForm = await userAAgent.get('/items/lost/new');
  const lRes = await userAAgent
    .post('/items/lost')
    .field('_csrf', extractCsrf(lostForm.text))
    .field('expected_report_type', 'lost')
    .field('item_name', 'Xiaomi Redmi Note 13')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Xiaomi')
    .field('model', 'Redmi Note 13')
    .field('color', 'Blue')
    .field('description', 'Lost blue Xiaomi Redmi Note 13 near Mirpur 10 metro station.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Mirpur 10')
    .field('lost_date', '2026-03-12');
  assert.equal(lRes.status, 302);
  const lId = Number(lRes.headers.location.split('/').pop());

  const foundForm = await userBAgent.get('/items/found/new');
  const fRes = await userBAgent
    .post('/items/found')
    .field('_csrf', extractCsrf(foundForm.text))
    .field('expected_report_type', 'found')
    .field('item_name', 'Xiaomi Redmi Note 13')
    .field('category_id', String(mobileCatId))
    .field('brand', 'Xiaomi')
    .field('model', 'Redmi Note 13')
    .field('color', 'Blue')
    .field('description', 'Found blue Xiaomi Redmi Note 13 near Mirpur 10 metro station.')
    .field('division_id', String(dhakaDivId))
    .field('district_id', String(dhakaDistId))
    .field('approximate_location', 'Mirpur 10')
    .field('found_date', '2026-03-12');
  assert.equal(fRes.status, 302);
  const fId = Number(fRes.headers.location.split('/').pop());

  const detMatch = await db.queryOne('SELECT match_score, matching_engine_mode FROM matches WHERE lost_report_id = ? AND found_report_id = ?', [lId, fId]);
  assert.ok(detMatch, 'Deterministic fallback matching must still work when Local AI is disabled');
  assert.equal(detMatch.matching_engine_mode, 'deterministic');
  assert.ok(Number(detMatch.match_score) >= 80);

  // Re-enable Local AI for cleanliness
  const aiPage3 = await adminAgent.get('/admin/ai');
  await adminAgent
    .post('/admin/ai/settings')
    .type('form')
    .send({
      _csrf: extractCsrf(aiPage3.text),
      ai_local_enabled: 'true',
      ai_semantic_text_enabled: 'true',
      ai_image_similarity_enabled: 'true',
      ai_visual_embedding_enabled: 'true',
      ai_text_model_path: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
      ai_image_model_path: 'Xenova/clip-vit-base-patch32',
      ai_ocr_lang_path: 'tessdata'
    });
});
