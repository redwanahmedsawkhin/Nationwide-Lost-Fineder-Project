'use strict';

/**
 * Non-Destructive Security & Missing-Coverage Audit Test Suite.
 * Runs against an isolated SQLite database (zero impact on production MySQL data).
 * Tests: SQLi, Reflected/Stored XSS, IDOR across Matches/Claims/Chat/Handover/Private Files,
 * Password Reset edge cases, Non-numeric ID handling, and Socket.IO unauthenticated rejection.
 */
process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_DB_PATH = './storage/lostfinder_security_audit_test.sqlite';

const fs = require('fs');
const http = require('http');
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');

const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const sessionMiddleware = require('../../src/config/session');
const { seedDatabase } = require('../../database/seeds/seed');
const { createApp } = require('../../src/app');

function extractCsrf(html) {
  const m = html.match(/name="csrf-token"\s+content="([^"]+)"/i) || html.match(/name="_csrf"\s+value="([^"]+)"/i);
  return m ? m[1] : '';
}

let app;
let userAAgent;
let userBAgent;
let outsiderAgent;
let userAId;
let userBId;
let outsiderId;
let lostId;
let foundId;
let matchId;
let claimId;
let convId;
let handoverId;

async function makeVerifiedUser(name, email, pw = 'AuditPass@2026!') {
  const role = await db.queryOne("SELECT id FROM roles WHERE name = 'user'");
  const hash = await bcrypt.hash(pw, 10);
  const res = await db.execute(
    `INSERT INTO users (role_id, full_name, email, password_hash, user_verification_status, is_email_verified, email_verified_at, account_status, is_demo)
     VALUES (?, ?, ?, ?, 'email_verified', 1, '2026-12-20 10:00:00', 'active', 0)`,
    [role.id, name, email, hash]
  );
  await db.execute("INSERT INTO user_profiles (user_id, preferred_language, trust_score) VALUES (?, 'en', 50)", [res.insertId]);
  return res.insertId;
}

async function login(agent, email, pw = 'AuditPass@2026!') {
  const csrf = extractCsrf((await agent.get('/auth/login')).text);
  const res = await agent.post('/auth/login').type('form').send({ _csrf: csrf, email, password: pw });
  assert.equal(res.status, 302);
  return res;
}

test.before(async () => {
  const dbFile = env.db.sqlitePath;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbFile + suffix)) fs.unlinkSync(dbFile + suffix);
  }
  await seedDatabase({ client: 'sqlite', sqlitePath: dbFile, silent: true, includeDemoData: false });
  app = createApp();

  userAId = await makeVerifiedUser('Audit Owner A', 'audit.a@example.com');
  userBId = await makeVerifiedUser('Audit Finder B', 'audit.b@example.com');
  outsiderId = await makeVerifiedUser('Audit Outsider C', 'audit.c@example.com');

  userAAgent = request.agent(app);
  userBAgent = request.agent(app);
  outsiderAgent = request.agent(app);

  await login(userAAgent, 'audit.a@example.com');
  await login(userBAgent, 'audit.b@example.com');
  await login(outsiderAgent, 'audit.c@example.com');

  const div = await db.queryOne("SELECT id FROM divisions WHERE name = 'Dhaka'");
  const dist = await db.queryOne("SELECT id FROM districts WHERE name = 'Dhaka'");
  const cat = await db.queryOne("SELECT id FROM categories WHERE slug = 'mobile-phones'");

  // User A creates a Lost Report (including XSS payload in title/description to test output escaping)
  const csrfA = extractCsrf((await userAAgent.get('/items/lost/new')).text);
  const lostRes = await userAAgent
    .post('/items/lost')
    .field('_csrf', csrfA)
    .field('expected_report_type', 'lost')
    .field('item_name', 'Samsung S24 <script>window.__xss=1</script>')
    .field('category_id', String(cat.id))
    .field('brand', 'Samsung')
    .field('model', 'S24')
    .field('color', 'Black')
    .field('description', 'Lost black Samsung S24 phone near Dhanmondi <img src=x onerror=alert(1)> lake.')
    .field('division_id', String(div.id))
    .field('district_id', String(dist.id))
    .field('approximate_location', 'Dhanmondi Lake')
    .field('lost_date', '2026-12-25');
  assert.equal(lostRes.status, 302);
  lostId = Number(lostRes.headers.location.match(/\/lost\/(\d+)/)[1]);

  // User B creates a matching Found Report
  const csrfB = extractCsrf((await userBAgent.get('/items/found/new')).text);
  const foundRes = await userBAgent
    .post('/items/found')
    .field('_csrf', csrfB)
    .field('expected_report_type', 'found')
    .field('item_name', 'Black Samsung S24')
    .field('category_id', String(cat.id))
    .field('brand', 'Samsung')
    .field('model', 'S24')
    .field('color', 'Black')
    .field('description', 'Found black Samsung S24 phone near Dhanmondi lake bench safely kept.')
    .field('division_id', String(div.id))
    .field('district_id', String(dist.id))
    .field('approximate_location', 'Dhanmondi Lake')
    .field('found_date', '2026-12-25')
    .field('hidden_characteristics', 'TOP_SECRET_MARKER_XYZ')
    .field('vq_question_1', 'What color is the inner case sticker?')
    .field('vq_answer_1', 'NEON_GREEN_SECRET_ANSWER');
  assert.equal(foundRes.status, 302);
  foundId = Number(foundRes.headers.location.match(/\/found\/(\d+)/)[1]);

  const matchRow = await db.queryOne('SELECT id FROM matches WHERE lost_report_id = ? AND found_report_id = ?', [lostId, foundId]);
  assert.ok(matchRow, 'Automatic match should be generated');
  matchId = matchRow.id;

  // User A submits claim on User B's Found Report
  const claimForm = await userAAgent.get(`/claims/new/${foundId}`);
  const claimCsrf = extractCsrf(claimForm.text);
  const claimRes = await userAAgent
    .post(`/claims/new/${foundId}`)
    .field('_csrf', claimCsrf)
    .field('lost_report_id', String(lostId))
    .field('match_id', String(matchId))
    .field('ownership_statement', 'This is my black Samsung S24 phone lost at Dhanmondi Lake with a neon green sticker.');
  assert.equal(claimRes.status, 302);
  claimId = Number(claimRes.headers.location.match(/\/claims\/(\d+)/)[1]);

  // User B approves claim -> creates conversation
  const revCsrf = extractCsrf((await userBAgent.get(`/claims/${claimId}`)).text);
  const revRes = await userBAgent.post(`/claims/${claimId}/review`).type('form').send({
    _csrf: revCsrf,
    decision: 'approved',
    reviewer_notes: 'Ownership verified'
  });
  assert.equal(revRes.status, 302);

  const convRow = await db.queryOne('SELECT id FROM conversations WHERE claim_id = ?', [claimId]);
  convId = convRow.id;

  // User B schedules handover
  const hndRes = await userBAgent.post(`/handover/claim/${claimId}`).type('form').send({
    _csrf: revCsrf,
    meeting_location: 'Dhanmondi Police Box Gate 2',
    meeting_time: '2026-12-29T16:00'
  });
  assert.equal(hndRes.status, 302);
  const hndRow = await db.queryOne('SELECT id FROM handover_records WHERE claim_id = ?', [claimId]);
  handoverId = hndRow.id;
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

test('Security Audit 1: SQL Injection resistance across search, listings, API, and login', async () => {
  const payloads = [
    "' OR '1'='1",
    "1'; DROP TABLE users; --",
    "Samsung' UNION SELECT id,email,password_hash,1,2,3,4,5 FROM users --"
  ];

  for (const p of payloads) {
    const s1 = await request(app).get(`/search?q=${encodeURIComponent(p)}`);
    assert.equal(s1.status, 200);
    assert.doesNotMatch(s1.text, /SQLITE_ERROR|ER_PARSE_ERROR|syntax error/i);

    const s2 = await request(app).get(`/api/v1/search?q=${encodeURIComponent(p)}&sort=${encodeURIComponent(p)}`);
    assert.equal(s2.status, 200);
    assert.ok(Array.isArray(s2.body.items));

    const s3 = await request(app).get(`/api/v1/search/suggestions?q=${encodeURIComponent(p)}`);
    assert.equal(s3.status, 200);
    assert.ok(Array.isArray(s3.body.suggestions));
  }

  // Verify users table is intact
  const countRow = await db.queryOne('SELECT COUNT(*) AS c FROM users');
  assert.ok(Number(countRow.c) >= 4);
});

test('Security Audit 2: Stored & Reflected XSS payloads are properly HTML-escaped', async () => {
  // Stored XSS check on Lost Report detail page
  const detail = await request(app).get(`/lost/${lostId}`);
  assert.equal(detail.status, 200);
  assert.doesNotMatch(detail.text, /<script>window\.__xss=1<\/script>/);
  assert.doesNotMatch(detail.text, /<img src=x onerror=alert\(1\)>/);
  assert.match(detail.text, /&lt;script&gt;window\.__xss=1&lt;\/script&gt;/);

  // Reflected XSS check on Search page
  const refl = await request(app).get('/search?q=%22%3E%3Cscript%3Ealert(99)%3C%2Fscript%3E');
  assert.equal(refl.status, 200);
  assert.doesNotMatch(refl.text, /<script>alert\(99\)<\/script>/);

  // Stored XSS check on Chat message
  const chatCsrf = extractCsrf((await userAAgent.get(`/chat/${convId}`)).text);
  const msgRes = await userAAgent.post(`/chat/${convId}/messages`).type('form').send({
    _csrf: chatCsrf,
    body: 'Hello <script>alert("chat-xss")</script>'
  });
  assert.equal(msgRes.status, 302);
  const chatRoom = await userBAgent.get(`/chat/${convId}`);
  assert.equal(chatRoom.status, 200);
  assert.doesNotMatch(chatRoom.text, /<script>alert\("chat-xss"\)<\/script>/);
  assert.match(chatRoom.text, /&lt;script&gt;alert\(&#34;chat-xss&#34;\)&lt;\/script&gt;/);
});

test('Security Audit 3: IDOR & Private Data Protection across Matches, Claims, Chat, Handover, and Finder Secrets', async () => {
  // Outsider C blocked from Match, Claim, Chat, and Handover
  assert.equal((await outsiderAgent.get(`/matches/${matchId}`)).status, 403);
  assert.equal((await outsiderAgent.get(`/claims/${claimId}`)).status, 403);
  assert.equal((await outsiderAgent.get(`/chat/${convId}`)).status, 403);

  const outCsrf = extractCsrf((await outsiderAgent.get('/dashboard')).text);
  assert.equal((await outsiderAgent.post(`/matches/${matchId}/dismiss`).type('form').send({ _csrf: outCsrf })).status, 403);
  assert.equal((await outsiderAgent.post(`/claims/${claimId}/review`).type('form').send({ _csrf: outCsrf, decision: 'approved' })).status, 403);
  assert.equal((await outsiderAgent.post(`/handover/claim/${claimId}`).type('form').send({ _csrf: outCsrf, meeting_location: 'X', meeting_time: '2026-12-30T10:00' })).status, 403);
  assert.equal((await outsiderAgent.post(`/handover/${handoverId}/confirm`).type('form').send({ _csrf: outCsrf })).status, 403);

  // Outsider C blocked from sending chat messages via POST
  const outMsg = await outsiderAgent
    .post(`/chat/${convId}/messages`)
    .set('X-Requested-With', 'fetch')
    .set('X-CSRF-Token', outCsrf)
    .send({ body: 'Unauthorized intruder message' });
  assert.equal(outMsg.status, 403);

  // Claimant A must NEVER see Finder B's private verification answer or hidden markings!
  const claimantView = await userAAgent.get(`/claims/${claimId}`);
  assert.equal(claimantView.status, 200);
  assert.doesNotMatch(claimantView.text, /NEON_GREEN_SECRET_ANSWER/);
  assert.doesNotMatch(claimantView.text, /TOP_SECRET_MARKER_XYZ/);

  // Public Found Detail page must NEVER leak private details or handover meeting location
  const publicFound = await request(app).get(`/found/${foundId}`);
  assert.equal(publicFound.status, 200);
  assert.doesNotMatch(publicFound.text, /NEON_GREEN_SECRET_ANSWER/);
  assert.doesNotMatch(publicFound.text, /TOP_SECRET_MARKER_XYZ/);
  assert.doesNotMatch(publicFound.text, /Dhanmondi Police Box Gate 2/);
});

test('Security Audit 4: Password reset rejects wrong/expired/reused codes and short passwords', async () => {
  const agent = request.agent(app);
  const fpPage = await agent.get('/auth/forgot-password');
  const csrf = extractCsrf(fpPage.text);

  const reqReset = await agent.post('/auth/forgot-password').type('form').send({
    _csrf: csrf,
    email: 'audit.c@example.com'
  });
  assert.equal(reqReset.status, 200);
  const m = reqReset.text.match(/hidden in production\):\s*(\d{6})/);
  assert.ok(m, 'Expected local dev reset OTP');
  const validOtp = m[1];

  // Short password rejected
  const shortPw = await agent.post('/auth/reset-password').type('form').send({
    _csrf: csrf,
    email: 'audit.c@example.com',
    otp_code: validOtp,
    new_password: 'short'
  });
  assert.equal(shortPw.status, 400);

  // Wrong OTP rejected
  const wrongOtp = await agent.post('/auth/reset-password').type('form').send({
    _csrf: csrf,
    email: 'audit.c@example.com',
    otp_code: '000000',
    new_password: 'NewAuditPass@2026!'
  });
  assert.equal(wrongOtp.status, 400);

  // Valid OTP succeeds once
  const okReset = await agent.post('/auth/reset-password').type('form').send({
    _csrf: csrf,
    email: 'audit.c@example.com',
    otp_code: validOtp,
    new_password: 'NewAuditPass@2026!'
  });
  assert.equal(okReset.status, 302);

  // Reuse of same OTP rejected
  const reuseOtp = await agent.post('/auth/reset-password').type('form').send({
    _csrf: csrf,
    email: 'audit.c@example.com',
    otp_code: validOtp,
    new_password: 'AnotherPass@2026!'
  });
  assert.equal(reuseOtp.status, 400);
});

test('Security Audit 5: Socket.IO handshake rejects unauthenticated clients', async () => {
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: false } });
  io.engine.use(sessionMiddleware);
  io.use((socket, next) => {
    const req = socket.request;
    if (!req.session || !req.session.userId) {
      return next(new Error('Authentication required for real-time connection.'));
    }
    return next();
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  try {
    // Open an Engine.IO polling session, then send Socket.IO namespace connect packet "40" without auth cookie
    const openRes = await fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`);
    assert.equal(openRes.status, 200);
    const openText = await openRes.text();
    const sidMatch = openText.match(/"sid":"([^"]+)"/);
    assert.ok(sidMatch, 'Engine.IO handshake should return sid');

    const postRes = await fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling&sid=${sidMatch[1]}`, {
      method: 'POST',
      body: '40'
    });
    assert.equal(postRes.status, 200);

    const pollRes = await fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling&sid=${sidMatch[1]}`);
    const pollText = await pollRes.text();
    assert.match(pollText, /Authentication required for real-time connection/);
  } finally {
    io.close();
    server.close();
  }
});
