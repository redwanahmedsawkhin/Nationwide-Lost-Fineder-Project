'use strict';

/**
 * Idempotent Rich Demo Data Seeder for LostFinder Bangladesh.
 *
 * Safety guarantees:
 * - Refuses to run when NODE_ENV === 'production'.
 * - Never deletes, modifies, or overwrites real user records (is_demo = 0).
 * - Never duplicates demo users, reports, or images on repeated execution.
 * - Uses verified Bangladesh division/district/upazila foreign keys and verified
 *   local item photographs in `src/public/uploads/public/demo/`.
 * - Automatically evaluates real weighted matches across seeded demo Lost & Found pairs.
 */

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { runMigrations } = require('../migrate');
const { seedDatabase } = require('./seed');
const caseIdService = require('../../src/services/caseIdService');
const privacyService = require('../../src/services/privacyService');
const matchingService = require('../../src/services/matchingService');
const { DEMO_USERS, DEMO_LOST_REPORTS, DEMO_FOUND_REPORTS } = require('./demoDataset');

const DEMO_IMG_DIR = path.resolve(__dirname, '..', '..', 'src', 'public', 'uploads', 'public', 'demo');

function getImageInfo(file) {
  if (!file) return null;
  const fullPath = path.join(DEMO_IMG_DIR, file);
  if (!fs.existsSync(fullPath)) return null;
  const stat = fs.statSync(fullPath);
  if (stat.size < 1024) return null;
  const buf = Buffer.alloc(12);
  const fd = fs.openSync(fullPath, 'r');
  fs.readSync(fd, buf, 0, 12, 0);
  fs.closeSync(fd);
  let mime = 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) mime = 'image/png';
  else if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') mime = 'image/webp';
  return {
    relPath: `demo/${file}`,
    originalName: file,
    mime,
    size: stat.size
  };
}

function dateDaysAgo(n) {
  const d = new Date(Date.now() - Number(n || 1) * 86400000);
  return d.toISOString().slice(0, 10);
}

async function ensureImageForReport(tx, { itemId, reportType, reportId, imageFile, uploadedBy }) {
  const existingImg = await tx.queryOne(
    'SELECT id FROM item_images WHERE report_type = ? AND report_id = ? AND storage_zone = ? LIMIT 1',
    [reportType, reportId, 'public']
  );
  if (existingImg) return { attached: false, alreadyHad: true };

  const info = getImageInfo(imageFile);
  if (!info) return { attached: false, missing: imageFile };

  await tx.execute(
    `INSERT INTO item_images (item_id, report_type, report_id, filename, original_name, mime_type, file_size, storage_zone, is_sensitive, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'public', 0, ?)`,
    [itemId, reportType, reportId, info.relPath, info.originalName, info.mime, info.size, uploadedBy]
  );
  return { attached: true };
}

async function seedRichDemoData(options = {}) {
  if (env.isProd) {
    throw new Error('REFUSED: Demo data seeder must NEVER be run in NODE_ENV=production.');
  }

  const silent = Boolean(options.silent);
  await runMigrations({ silent: true });
  await seedDatabase({ silent: true, includeDemoData: false });

  // Build lookup maps from live DB
  const userRole = await db.queryOne("SELECT id FROM roles WHERE name = 'user'");
  const [catRows] = await db.query('SELECT id, slug FROM categories');
  const catMap = Object.fromEntries(catRows.map((c) => [c.slug, c.id]));

  const [divRows] = await db.query('SELECT id, name FROM divisions');
  const divMap = Object.fromEntries(divRows.map((d) => [d.name, d.id]));

  const [distRows] = await db.query('SELECT id, division_id, name, latitude, longitude FROM districts');
  const distMap = {};
  for (const d of distRows) {
    distMap[`${d.division_id}:${d.name}`] = d;
  }

  const [upaRows] = await db.query('SELECT id, district_id, name FROM upazilas');
  const upaMap = {};
  for (const u of upaRows) {
    upaMap[`${u.district_id}:${u.name}`] = u.id;
  }

  // 1. Seed 10 fictional demo users (idempotent)
  const demoUserMap = {};
  const demoPassHash = await bcrypt.hash('DemoUser@2026!', 10);
  let usersCreated = 0;

  for (const u of DEMO_USERS) {
    const existing = await db.queryOne('SELECT id FROM users WHERE email = ?', [u.email]);
    if (existing) {
      demoUserMap[u.email] = existing.id;
      continue;
    }
    const divId = divMap[u.div] || null;
    const dist = divId ? distMap[`${divId}:${u.dist}`] : null;
    const userId = await db.transaction(async (tx) => {
      const r = await tx.execute(
        `INSERT INTO users (role_id, full_name, email, phone, password_hash, user_verification_status, is_email_verified, is_phone_verified, account_status, is_demo)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'active', 1)`,
        [userRole.id, u.full_name, u.email, demoPassHash, u.status, u.verifiedEmail, u.verifiedPhone]
      );
      await tx.execute(
        `INSERT IGNORE INTO user_profiles (user_id, division_id, district_id, preferred_language, trust_score)
         VALUES (?, ?, ?, 'en', 75)`,
        [r.insertId, divId, dist ? dist.id : null]
      );
      return r.insertId;
    });
    demoUserMap[u.email] = userId;
    usersCreated++;
  }

  const missingImages = [];
  let lostCreated = 0;
  let foundCreated = 0;
  let imagesAttached = 0;
  const createdLostIds = [];
  const createdFoundIds = [];

  // 2. Seed 22 Demo Lost Reports (idempotent by item_name + is_demo=1)
  for (const rep of DEMO_LOST_REPORTS) {
    const userId = demoUserMap[rep.user];
    const catId = catMap[rep.category];
    const divId = divMap[rep.div];
    const dist = distMap[`${divId}:${rep.dist}`];
    const upaId = dist ? (upaMap[`${dist.id}:${rep.upa}`] || null) : null;

    if (!userId || !catId || !divId || !dist) {
      throw new Error(`Invalid taxonomy/location mapping for Lost report "${rep.item_name}"`);
    }

    const existing = await db.queryOne(
      `SELECT lr.id, lr.item_id, lr.user_id
       FROM lost_reports lr JOIN items i ON lr.item_id = i.id
       WHERE lr.is_demo = 1 AND i.item_name = ? AND lr.deleted_at IS NULL LIMIT 1`,
      [rep.item_name]
    );

    if (existing) {
      await db.transaction(async (tx) => {
        const resImg = await ensureImageForReport(tx, {
          itemId: existing.item_id,
          reportType: 'lost',
          reportId: existing.id,
          imageFile: rep.image,
          uploadedBy: existing.user_id
        });
        if (resImg.attached) imagesAttached++;
        if (resImg.missing) missingImages.push(resImg.missing);
      });
      continue;
    }

    const created = await db.transaction(async (tx) => {
      const caseId = await caseIdService.generateCaseId(tx);
      const itemRes = await tx.execute(
        `INSERT INTO items (category_id, item_name, brand, model, color, description, unique_characteristics)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [catId, rep.item_name, rep.brand || null, rep.model || null, rep.color || null, rep.description, rep.unique_characteristics || null]
      );
      const lrRes = await tx.execute(
        `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, latitude, longitude, lost_date, lost_time, report_status, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          caseId, userId, itemRes.insertId, divId, dist.id, upaId,
          rep.location, dist.latitude, dist.longitude,
          dateDaysAgo(rep.daysAgo), rep.time || null, rep.status || 'published'
        ]
      );
      const resImg = await ensureImageForReport(tx, {
        itemId: itemRes.insertId,
        reportType: 'lost',
        reportId: lrRes.insertId,
        imageFile: rep.image,
        uploadedBy: userId
      });
      if (resImg.attached) imagesAttached++;
      if (resImg.missing) missingImages.push(resImg.missing);
      return lrRes.insertId;
    });
    createdLostIds.push(created);
    lostCreated++;
  }

  // 3. Seed 22 Demo Found Reports (idempotent by item_name + is_demo=1)
  for (const rep of DEMO_FOUND_REPORTS) {
    const userId = demoUserMap[rep.user];
    const catId = catMap[rep.category];
    const divId = divMap[rep.div];
    const dist = distMap[`${divId}:${rep.dist}`];
    const upaId = dist ? (upaMap[`${dist.id}:${rep.upa}`] || null) : null;
    const imgFile = rep.uniqueImageOverride || rep.image;

    if (!userId || !catId || !divId || !dist) {
      throw new Error(`Invalid taxonomy/location mapping for Found report "${rep.item_name}"`);
    }

    const existing = await db.queryOne(
      `SELECT fr.id, fr.item_id, fr.user_id
       FROM found_reports fr JOIN items i ON fr.item_id = i.id
       WHERE fr.is_demo = 1 AND i.item_name = ? AND fr.deleted_at IS NULL LIMIT 1`,
      [rep.item_name]
    );

    if (existing) {
      await db.transaction(async (tx) => {
        const resImg = await ensureImageForReport(tx, {
          itemId: existing.item_id,
          reportType: 'found',
          reportId: existing.id,
          imageFile: imgFile,
          uploadedBy: existing.user_id
        });
        if (resImg.attached) imagesAttached++;
        if (resImg.missing) missingImages.push(resImg.missing);
      });
      continue;
    }

    const created = await db.transaction(async (tx) => {
      const caseId = await caseIdService.generateCaseId(tx);
      const itemRes = await tx.execute(
        `INSERT INTO items (category_id, item_name, brand, model, color, description)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [catId, rep.item_name, rep.brand || null, rep.model || null, rep.color || null, rep.description]
      );
      const frRes = await tx.execute(
        `INSERT INTO found_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, latitude, longitude, found_date, found_time, report_status, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          caseId, userId, itemRes.insertId, divId, dist.id, upaId,
          rep.location, dist.latitude, dist.longitude,
          dateDaysAgo(rep.daysAgo), rep.time || null, rep.status || 'published'
        ]
      );

      const pd = rep.privateDetails || {};
      await tx.execute(
        `INSERT INTO private_item_details (found_report_id, hidden_characteristics_encrypted, private_markings_encrypted, internal_details_encrypted)
         VALUES (?, ?, ?, ?)`,
        [
          frRes.insertId,
          privacyService.encryptText(pd.hidden || null),
          privacyService.encryptText(pd.markings || null),
          privacyService.encryptText(pd.internal || null)
        ]
      );

      for (const qObj of rep.questions || []) {
        await tx.execute(
          `INSERT INTO verification_questions (found_report_id, question_text, expected_answer_encrypted, created_by)
           VALUES (?, ?, ?, ?)`,
          [frRes.insertId, qObj.q, privacyService.encryptText(qObj.a), userId]
        );
      }

      const resImg = await ensureImageForReport(tx, {
        itemId: itemRes.insertId,
        reportType: 'found',
        reportId: frRes.insertId,
        imageFile: imgFile,
        uploadedBy: userId
      });
      if (resImg.attached) imagesAttached++;
      if (resImg.missing) missingImages.push(resImg.missing);
      return frRes.insertId;
    });
    createdFoundIds.push(created);
    foundCreated++;
  }

  // 4. Evaluate real weighted matches for newly created active demo reports
  let matchEvaluations = 0;
  for (const lid of createdLostIds) {
    const m = await matchingService.evaluateMatchesForReport('lost', lid, { notify: true, minScore: 45 });
    matchEvaluations += m.length;
  }
  for (const fid of createdFoundIds) {
    const m = await matchingService.evaluateMatchesForReport('found', fid, { notify: true, minScore: 45 });
    matchEvaluations += m.length;
  }

  // 5. Add one realistic demo claim (under_verification) if none exist yet on demo reports
  const existingDemoClaims = await db.queryOne(
    `SELECT COUNT(*) AS cnt FROM claims cl JOIN users u ON cl.claimant_id = u.id WHERE u.is_demo = 1`
  );
  if (Number(existingDemoClaims?.cnt || 0) === 0) {
    const rajFound = await db.queryOne(
      `SELECT fr.id, fr.user_id FROM found_reports fr JOIN items i ON fr.item_id = i.id
       WHERE fr.is_demo = 1 AND i.item_name = 'Blue Backpack found near Rajshahi University Campus' LIMIT 1`
    );
    const rajLost = await db.queryOne(
      `SELECT lr.id, lr.user_id FROM lost_reports lr JOIN items i ON lr.item_id = i.id
       WHERE lr.is_demo = 1 AND i.item_name = 'Royal Blue Student Backpack lost near Rajshahi University' LIMIT 1`
    );
    if (rajFound && rajLost && Number(rajFound.user_id) !== Number(rajLost.user_id)) {
      // Only create claim when claimant != finder
      const claimCode = caseIdService.generateReferenceCode('CLM');
      await db.execute(
        `INSERT INTO claims (claim_code, found_report_id, lost_report_id, claimant_id, claim_status, ownership_statement)
         VALUES (?, ?, ?, ?, 'under_review', ?)`,
        [claimCode, rajFound.id, rajLost.id, rajLost.user_id, 'This blue Wildcraft backpack is mine; the broken front zip pull has a metal keyring attached.']
      );
      await db.execute("UPDATE found_reports SET report_status = 'under_verification' WHERE id = ?", [rajFound.id]);
    } else if (rajFound) {
      // Different demo user submits claim
      const claimantId = demoUserMap['tanvir.demo@lostfinder.bd'];
      if (claimantId && claimantId !== rajFound.user_id) {
        const claimCode = caseIdService.generateReferenceCode('CLM');
        await db.execute(
          `INSERT INTO claims (claim_code, found_report_id, claimant_id, claim_status, ownership_statement)
           VALUES (?, ?, ?, 'under_review', ?)`,
          [claimCode, rajFound.id, claimantId, 'I lost a blue Wildcraft backpack near Rajshahi University campus with a metal keyring on the front zipper.']
        );
        await db.execute("UPDATE found_reports SET report_status = 'under_verification' WHERE id = ?", [rajFound.id]);
      }
    }
  }

  if (!silent) {
    console.log(`[DemoSeed] Complete! New demo users: ${usersCreated}, New Lost: ${lostCreated}, New Found: ${foundCreated}, Images attached: ${imagesAttached}, Matches computed: ${matchEvaluations}, Missing images: ${missingImages.length}`);
    if (missingImages.length > 0) console.warn('[DemoSeed] Missing images:', missingImages);
  }

  return { usersCreated, lostCreated, foundCreated, imagesAttached, matchEvaluations, missingImages };
}

if (require.main === module) {
  seedRichDemoData()
    .then(async () => {
      await db.closeDatabase();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[DemoSeed] Error:', err);
      await db.closeDatabase();
      process.exit(1);
    });
}

module.exports = { seedRichDemoData };
