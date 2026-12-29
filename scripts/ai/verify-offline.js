'use strict';

/**
 * True Offline Verification Script (Part 13 — Prove That It Is Local).
 *
 * Blocks ALL outbound external network requests (any non-loopback host in `fetch`, `http`, `https`, `net.Socket`)
 * and verifies end-to-end local execution of:
 * 1. Multilingual text matching (Bangla <-> English <-> Banglish via local ONNX MiniLM)
 * 2. Image similarity (64-bit DCT pHash + local OpenCLIP ViT-B/32 on two angles of same backpack)
 * 3. Lost Report + Found Report creation, automatic matching, and persistent in-app notifications
 * 4. Direct Claim (FOUND_BY_CLAIMANT) -> Accept -> Safe Handover -> Dual Confirmation -> RECOVERED
 *
 * Uses an isolated temporary SQLite database so live MySQL data is never modified.
 */

const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const path = require('path');

// 1. STRICT NETWORK EGRESS GUARD — block every non-loopback connection!
const blockedExternalAttempts = [];
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1', '0.0.0.0']);

function isLoopbackHost(host) {
  if (!host) return true;
  const clean = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  return LOOPBACK_HOSTS.has(clean);
}

const origFetch = globalThis.fetch;
globalThis.fetch = async (url, ...rest) => {
  const u = new URL(String(url));
  if (!isLoopbackHost(u.hostname)) {
    blockedExternalAttempts.push(`fetch:${u.href}`);
    throw new Error(`OFFLINE_GUARD_BLOCKED external fetch: ${u.href}`);
  }
  return origFetch(url, ...rest);
};

const origSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function patchedConnect(...args) {
  let host = null;
  if (typeof args[0] === 'object' && args[0] !== null) {
    host = args[0].host || args[0].hostname || (args[0].path ? 'localhost' : null);
  } else if (typeof args[1] === 'string') {
    host = args[1];
  }
  if (host && !isLoopbackHost(host)) {
    blockedExternalAttempts.push(`tcp:${host}`);
    throw new Error(`OFFLINE_GUARD_BLOCKED external TCP connect: ${host}`);
  }
  return origSocketConnect.apply(this, args);
};

for (const mod of [http, https]) {
  const origReq = mod.request;
  mod.request = function patchedReq(urlOrOpts, ...rest) {
    let hostname = null;
    if (typeof urlOrOpts === 'string') hostname = new URL(urlOrOpts).hostname;
    else if (urlOrOpts && typeof urlOrOpts === 'object') hostname = urlOrOpts.hostname || urlOrOpts.host;
    if (hostname && !isLoopbackHost(String(hostname).split(':')[0])) {
      blockedExternalAttempts.push(`http:${hostname}`);
      throw new Error(`OFFLINE_GUARD_BLOCKED external HTTP request: ${hostname}`);
    }
    return origReq.call(this, urlOrOpts, ...rest);
  };
}

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = `./storage/offline_verify_${process.pid}_${Date.now()}.sqlite`;
process.env.LOCAL_AI_ENABLED = 'true';
process.env.DEMO_MODE = 'true';

const request = require('supertest');
const db = require('../../src/config/database');
const { runMigrations } = require('../../database/migrate');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');
const textMatching = require('../../src/services/ai/textMatchingService');
const imageHashService = require('../../src/services/ai/imageHashService');
const imageMatchingService = require('../../src/services/ai/imageMatchingService');
const modelManager = require('../../src/services/ai/modelManager');
const { jobQueue } = require('../../src/services/ai/jobQueueService');

function extractCsrf(html) {
  const m = String(html || '').match(/name="_csrf"\s+value="([^"]+)"/i) ||
            String(html || '').match(/name="csrf-token"\s+content="([^"]+)"/i);
  return m ? m[1] : '';
}

async function runOfflineVerification() {
  console.log('=== LostFinder Bangladesh — Strict Offline Verification ===');
  console.log('Outbound network guard active: all non-loopback fetch/HTTP/HTTPS/TCP calls blocked.');

  await runMigrations({ silent: true });
  await seedDatabase({ silent: true, includeDemoData: false });
  const app = createApp();

  // 1. Offline Multilingual Text Matching (Bangla <-> English <-> Banglish)
  const bnEn = await textMatching.computeTextSimilarity(
    'কালো Samsung Galaxy ফোন ধানমন্ডি লেকের কাছে হারিয়েছে',
    'Black Samsung mobile lost near Dhanmondi Lake',
    { computeEmbeddingsIfMissing: true }
  );
  const banglishEn = await textMatching.computeTextSimilarity(
    'Amar ekta black Samsung phone Dhanmondi te hariye geche',
    'Black Samsung mobile lost near Dhanmondi Lake',
    { computeEmbeddingsIfMissing: true }
  );
  console.log(`[1] Offline Text Matching: BN<->EN score=${bnEn.score} (semantic=${bnEn.semanticScore}, mode=${bnEn.method}) | Banglish<->EN score=${banglishEn.score} (semantic=${banglishEn.semanticScore})`);

  // 2. Offline Image Matching (pHash + OpenCLIP on 2 angles of same backpack)
  const demoDir = path.resolve(__dirname, '..', '..', 'src', 'public', 'uploads', 'public', 'demo');
  const bp1 = path.join(demoDir, 'demo-48-brown-backpack-angle1.jpg');
  const bp2 = path.join(demoDir, 'demo-49-brown-backpack-angle2.jpg');
  const h1 = await imageHashService.computePerceptualHashFromFile(bp1);
  const h2 = await imageHashService.computePerceptualHashFromFile(bp2);
  const dupDist = imageHashService.hammingDistance(h1.phashHex, h1.phashHex);
  const angleDist = imageHashService.hammingDistance(h1.phashHex, h2.phashHex);
  const clip1 = await imageMatchingService.generateImageEmbeddingFromFile(bp1);
  const clip2 = await imageMatchingService.generateImageEmbeddingFromFile(bp2);
  const clipCos = clip1.available && clip2.available ? textMatching.cosineSimilarity(clip1.vector, clip2.vector) : null;
  console.log(`[2] Offline Image Matching: pHash(same)=${dupDist}/64, pHash(two angles)=${angleDist}/64 | OpenCLIP(two angles)=${clipCos ? clipCos.toFixed(4) : 'N/A'} (${clip1.dimensions}-dim)`);

  // 3. Offline Full HTTP Workflow: Register/Login -> Lost Report -> Found Report -> Auto Match -> In-App Notification -> Direct Claim -> Handover -> RECOVERED
  const owner = request.agent(app);
  const finder = request.agent(app);
  for (const [ag, email, name] of [[owner, 'offline.owner@demo.lostfinder.local', 'Offline Owner'], [finder, 'offline.finder@demo.lostfinder.local', 'Offline Finder']]) {
    const regPage = await ag.get('/auth/register');
    await ag.post('/auth/register').type('form').send({
      _csrf: extractCsrf(regPage.text), full_name: name, email, phone: '01711001122', password: 'OfflinePass#2026!', confirm_password: 'OfflinePass#2026!'
    });
    await db.execute("UPDATE users SET is_email_verified = 1, email_verified_at = NOW(), user_verification_status = 'email_verified', is_demo = 1 WHERE email = ?", [email]);
    const loginPage = await ag.get('/auth/login');
    await ag.post('/auth/login').type('form').send({ _csrf: extractCsrf(loginPage.text), email, password: 'OfflinePass#2026!' });
  }

  const catId = (await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'")).id;
  const dist = await db.queryOne("SELECT id, division_id FROM districts WHERE LOWER(name) = 'dhaka'");

  const lForm = await owner.get('/items/lost/new');
  const lRes = await owner.post('/items/lost')
    .field('_csrf', extractCsrf(lForm.text))
    .field('expected_report_type', 'lost')
    .field('item_name', 'কালো Samsung Galaxy ফোন')
    .field('category_id', String(catId))
    .field('brand', 'Samsung').field('model', 'Galaxy S24').field('color', 'কালো')
    .field('description', 'কালো Samsung Galaxy ফোন ধানমন্ডি লেকের কাছে হারিয়ে গেছে।')
    .field('division_id', String(dist.division_id)).field('district_id', String(dist.id))
    .field('approximate_location', 'Dhanmondi Lake').field('lost_date', '2026-03-15');
  const lostId = Number(lRes.headers.location.split('/').pop());

  const fForm = await finder.get('/items/found/new');
  const fRes = await finder.post('/items/found')
    .field('_csrf', extractCsrf(fForm.text))
    .field('expected_report_type', 'found')
    .field('item_name', 'Black Samsung Galaxy Phone')
    .field('category_id', String(catId))
    .field('brand', 'Samsung').field('model', 'Galaxy S24').field('color', 'Black')
    .field('description', 'Amar kache black Samsung Galaxy phone pawa geche Dhanmondi Lake er pashe.')
    .field('division_id', String(dist.division_id)).field('district_id', String(dist.id))
    .field('approximate_location', 'Dhanmondi Lake').field('found_date', '2026-03-15');
  const foundId = Number(fRes.headers.location.split('/').pop());

  const match = await db.queryOne('SELECT id, match_score, match_classification, matching_engine_mode FROM matches WHERE lost_report_id = ? AND found_report_id = ?', [lostId, foundId]);
  const ownerNotifs = await db.queryOne("SELECT COUNT(*) AS c FROM notifications WHERE type = 'possible_match'");
  console.log(`[3] Offline Auto-Match & Notifications: matchId=${match?.id}, score=${match?.match_score}%, band=${match?.match_classification}, mode=${match?.matching_engine_mode}, matchNotifications=${ownerNotifs?.c}`);

  // 4. Offline Direct Claim -> Accept -> Handover -> Dual Confirmation -> RECOVERED
  const dcForm = await finder.get(`/items/lost/${lostId}/claim/found`);
  const dcRes = await finder.post(`/items/lost/${lostId}/claim/found`)
    .field('_csrf', extractCsrf(dcForm.text))
    .field('has_item_physically', 'yes')
    .field('found_location_text', 'Dhanmondi Lake Bench 2')
    .field('found_date', '2026-03-15')
    .field('claimant_message', 'Offline verification handover test.');
  const claimId = Number(dcRes.headers.location.split('/').pop());

  const ownerClaimPage = await owner.get(`/claims/${claimId}`);
  await owner.post(`/claims/${claimId}/action`).type('form').send({ _csrf: extractCsrf(ownerClaimPage.text), action: 'accept' });

  const hndFormPage = await owner.get(`/claims/${claimId}`);
  await owner.post(`/handover/claim/${claimId}`).type('form').send({
    _csrf: extractCsrf(hndFormPage.text), meeting_location: 'Dhanmondi Helpdesk', meeting_time: '2026-03-20T14:00'
  });
  const hnd = await db.queryOne('SELECT id, handover_ref FROM handover_records WHERE claim_id = ?', [claimId]);

  await owner.post(`/handover/${hnd.id}/confirm`).type('form').send({ _csrf: extractCsrf((await owner.get(`/claims/${claimId}`)).text) });
  await finder.post(`/handover/${hnd.id}/confirm`).type('form').send({ _csrf: extractCsrf((await finder.get(`/claims/${claimId}`)).text) });

  const finalClaim = await db.queryOne('SELECT claim_status FROM claims WHERE id = ?', [claimId]);
  const finalLost = await db.queryOne('SELECT report_status FROM lost_reports WHERE id = ?', [lostId]);
  console.log(`[4] Offline Direct Claim & Handover: claim=${finalClaim.claim_status}, lostReport=${finalLost.report_status}, handoverRef=${hnd.handover_ref}`);
  console.log(`[5] External Network Attempts Blocked/Detected: ${blockedExternalAttempts.length}`);

  await jobQueue.stop();
  await modelManager.unloadAllModels();
  await db.closeDatabase();
  const dbPath = path.resolve(__dirname, '..', '..', process.env.SQLITE_DB_PATH);
  try { if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath); } catch (_) {}

  if (blockedExternalAttempts.length > 0 || finalLost.report_status !== 'recovered' || finalClaim.claim_status !== 'completed') {
    console.error('OFFLINE VERIFICATION FAILED!', blockedExternalAttempts);
    process.exit(1);
  }
  console.log('=== OFFLINE VERIFICATION PASSED (0 EXTERNAL NETWORK CALLS) ===');
}

runOfflineVerification().catch((err) => {
  console.error('Offline verification error:', err);
  process.exit(1);
});
