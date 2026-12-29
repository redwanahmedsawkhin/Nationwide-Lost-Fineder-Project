'use strict';

const bcrypt = require('bcryptjs');
const db = require('../../src/config/database');
const env = require('../../src/config/environment');
const { runMigrations } = require('../migrate');
const { DIVISIONS } = require('./bangladeshLocations');
const privacyService = require('../../src/services/privacyService');
const caseIdService = require('../../src/services/caseIdService');
const matchingService = require('../../src/services/matchingService');

const ROLES = [
  { name: 'guest', display_name: 'Guest', description: 'Unauthenticated visitor with public read-only access' },
  { name: 'user', display_name: 'Registered User', description: 'Verified community member able to report, claim, and chat' },
  { name: 'admin', display_name: 'Administrator', description: 'Platform moderator and system administrator' },
  { name: 'verified_org', display_name: 'Verified Organization', description: 'Admin-approved institutional partner (university, police, transport, hospital)' },
  { name: 'super_admin', display_name: 'Super Admin', description: 'Full system administrator with administrator role and platform security control' },
  { name: 'moderator', display_name: 'Moderator', description: 'Community moderator able to review reports, claims, and moderate regular accounts' }
];

const CATEGORIES = [
  { name: 'Mobile Phones', name_bn: 'মোবাইল ফোন', slug: 'mobile-phones', icon: 'bi-phone', description: 'Smartphones, feature phones, and SIM devices', sort_order: 1 },
  { name: 'Wallets', name_bn: 'মানিব্যাগ / ওয়ালেট', slug: 'wallets', icon: 'bi-wallet2', description: 'Leather wallets, purses, and cardholders', sort_order: 2 },
  { name: 'Bags', name_bn: 'ব্যাগ ও ব্যাকপ্যাক', slug: 'bags', icon: 'bi-briefcase', description: 'Backpacks, handbags, luggage, and laptop bags', sort_order: 3 },
  { name: 'Documents', name_bn: 'নথিপত্র ও ডকুমেন্টস', slug: 'documents', icon: 'bi-file-earmark-text', description: 'NID, passports, academic certificates, driving licenses', sort_order: 4 },
  { name: 'Laptops', name_bn: 'ল্যাপটপ', slug: 'laptops', icon: 'bi-laptop', description: 'Notebooks, ultrabooks, and MacBooks', sort_order: 5 },
  { name: 'Tablets', name_bn: 'ট্যাবলেট', slug: 'tablets', icon: 'bi-tablet', description: 'iPads, Android tablets, and e-readers', sort_order: 6 },
  { name: 'Watches', name_bn: 'ঘড়ি', slug: 'watches', icon: 'bi-watch', description: 'Analog watches and smartwatches', sort_order: 7 },
  { name: 'Keys', name_bn: 'চাবি', slug: 'keys', icon: 'bi-key', description: 'House keys, motorcycle keys, and car key fobs', sort_order: 8 },
  { name: 'Jewelry', name_bn: 'গয়না', slug: 'jewelry', icon: 'bi-gem', description: 'Rings, necklaces, bracelets, and ornaments', sort_order: 9 },
  { name: 'Electronics', name_bn: 'ইলেকট্রনিক্স', slug: 'electronics', icon: 'bi-headphones', description: 'Cameras, headphones, earbuds, powerbanks, drives', sort_order: 10 },
  { name: 'Bicycles', name_bn: 'সাইকেল', slug: 'bicycles', icon: 'bi-bicycle', description: 'Bicycles and cycling gear', sort_order: 11 },
  { name: 'Clothing', name_bn: 'পোশাক', slug: 'clothing', icon: 'bi-bag-heart', description: 'Jackets, coats, eyewear, and personal attire', sort_order: 12 },
  { name: 'Books', name_bn: 'বই ও নোটবুক', slug: 'books', icon: 'bi-book', description: 'Textbooks, diaries, and academic notes', sort_order: 13 },
  { name: 'Accessories', name_bn: 'অ্যাক্সেসরিজ', slug: 'accessories', icon: 'bi-eyeglasses', description: 'Spectacles, umbrellas, belts, and everyday items', sort_order: 14 },
  { name: 'Pets', name_bn: 'পোষা প্রাণী', slug: 'pets', icon: 'bi-heart', description: 'Lost or found domestic pets (cats, dogs, birds)', sort_order: 15 },
  { name: 'Other', name_bn: 'অন্যান্য', slug: 'other', icon: 'bi-box-seam', description: 'Miscellaneous personal belongings', sort_order: 16 }
];

async function seedDatabase(options = {}) {
  const { silent = false, includeDemoData = true } = options;
  await runMigrations({ silent: true, ...options });

  // 1. Seed Roles
  for (const r of ROLES) {
    await db.execute(
      `INSERT IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)`,
      [r.name, r.display_name, r.description]
    );
  }
  const roleMap = {};
  const [roleRows] = await db.query('SELECT id, name FROM roles');
  for (const r of roleRows) roleMap[r.name] = r.id;

  // 2. Seed Categories
  for (const c of CATEGORIES) {
    await db.execute(
      `INSERT IGNORE INTO categories (name, name_bn, slug, icon, description, sort_order) VALUES (?, ?, ?, ?, ?, ?)`,
      [c.name, c.name_bn, c.slug, c.icon, c.description, c.sort_order]
    );
  }
  const catMap = {};
  const [catRows] = await db.query('SELECT id, slug FROM categories');
  for (const c of catRows) catMap[c.slug] = c.id;

  // 3. Seed All 8 Divisions, 64 Districts, Upazilas, Local Areas
  const divMap = {};
  const distMap = {};
  const upazilaMap = {};

  for (const div of DIVISIONS) {
    await db.execute(
      `INSERT IGNORE INTO divisions (name, name_bn, latitude, longitude) VALUES (?, ?, ?, ?)`,
      [div.name, div.name_bn, div.latitude, div.longitude]
    );
    const divRow = await db.queryOne('SELECT id FROM divisions WHERE name = ?', [div.name]);
    divMap[div.name] = divRow.id;

    for (const dist of div.districts) {
      await db.execute(
        `INSERT IGNORE INTO districts (division_id, name, name_bn, latitude, longitude) VALUES (?, ?, ?, ?, ?)`,
        [divRow.id, dist.name, dist.name_bn, dist.lat, dist.lng]
      );
      const distRow = await db.queryOne(
        'SELECT id FROM districts WHERE division_id = ? AND name = ?',
        [divRow.id, dist.name]
      );
      distMap[dist.name] = { id: distRow.id, divisionId: divRow.id, lat: dist.lat, lng: dist.lng };

      for (const upa of dist.upazilas || []) {
        await db.execute(
          `INSERT IGNORE INTO upazilas (district_id, name, name_bn) VALUES (?, ?, ?)`,
          [distRow.id, upa.name, upa.name_bn]
        );
        const upaRow = await db.queryOne(
          'SELECT id FROM upazilas WHERE district_id = ? AND name = ?',
          [distRow.id, upa.name]
        );
        upazilaMap[`${dist.name}:${upa.name}`] = upaRow.id;

        for (const areaName of upa.areas || []) {
          await db.execute(
            `INSERT IGNORE INTO local_areas (upazila_id, name) VALUES (?, ?)`,
            [upaRow.id, areaName]
          );
        }
      }
    }
  }

  // 4. Default Platform Settings
  const defaultSettings = [
    ['matching_weights', JSON.stringify(matchingService.DEFAULT_WEIGHTS), 'Weighted attribute percentages for matching engine (total 100)'],
    ['auto_publish_reports', 'true', 'Publish new reports immediately or hold for moderation'],
    ['min_match_score', '40', 'Minimum percentage score to record a potential match'],
    ['demo_banner_enabled', 'true', 'Display development demo notice clearly on demonstration records']
  ];
  for (const [k, v, d] of defaultSettings) {
    await db.execute(
      `INSERT IGNORE INTO platform_settings (setting_key, setting_value, description) VALUES (?, ?, ?)`,
      [k, v, d]
    );
  }

  // 5. Initial Administrator Account (from environment variables ONLY — never hardcoded, never overwrites existing admin)
  const existingAnyAdmin = await db.queryOne(
    `SELECT u.id, u.email FROM users u JOIN roles r ON u.role_id = r.id WHERE r.name IN ('super_admin', 'admin') AND u.deleted_at IS NULL LIMIT 1`
  );
  let adminId = existingAnyAdmin ? existingAnyAdmin.id : null;

  if (!existingAnyAdmin) {
    if (env.seedAdmin.email && env.seedAdmin.password) {
      const normalizedAdminEmail = String(env.seedAdmin.email).trim().toLowerCase();
      const existingByEmail = await db.queryOne('SELECT id FROM users WHERE email = ?', [normalizedAdminEmail]);
      if (!existingByEmail) {
        const adminHash = await bcrypt.hash(env.seedAdmin.password, 12);
        const res = await db.execute(
          `INSERT INTO users (role_id, full_name, email, phone, password_hash, user_verification_status, is_email_verified, email_verified_at, is_phone_verified, is_identity_verified, account_status, is_demo)
           VALUES (?, ?, ?, ?, ?, 'identity_verified', 1, CURRENT_TIMESTAMP, 1, 1, 'active', 0)`,
          [roleMap.super_admin || roleMap.admin, env.seedAdmin.name, normalizedAdminEmail, null, adminHash]
        );
        adminId = res.insertId;
        await db.execute('INSERT IGNORE INTO user_profiles (user_id, preferred_language, trust_score) VALUES (?, ?, ?)', [adminId, 'en', 100]);
      } else {
        adminId = existingByEmail.id;
      }
    } else if (!silent) {
      console.warn('[Seed] No existing admin found and SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD are unset. Set them in .env or run `npm run admin:rotate-password -- --create`.');
    }
  }

  if (!includeDemoData) {
    if (!silent) console.log('[Seed] Core taxonomy, Bangladesh geography, and admin account seeded.');
    return { adminId };
  }

  // 6. Demo Community Users (clearly flagged is_demo = 1 internally)
  const demoUsers = [
    { full_name: 'Tanvir Rahman', email: 'tanvir.demo@lostfinder.bd', phone: '+8801711000101', password: 'DemoUser@2026!', status: 'email_verified', ev: 1, pv: 1, div: 'Dhaka', dist: 'Dhaka' },
    { full_name: 'Nusrat Jahan', email: 'nusrat.demo@lostfinder.bd', phone: '+8801811000102', password: 'DemoUser@2026!', status: 'phone_verified', ev: 1, pv: 1, div: 'Dhaka', dist: 'Faridpur' },
    { full_name: 'Kamrul Hasan', email: 'kamrul.demo@lostfinder.bd', phone: '+8801911000103', password: 'DemoUser@2026!', status: 'identity_verified', ev: 1, pv: 1, div: 'Chattogram', dist: 'Chattogram' },
    { full_name: 'Farhana Akter', email: 'farhana.demo@lostfinder.bd', phone: '+8801611000104', password: 'DemoUser@2026!', status: 'email_verified', ev: 1, pv: 0, div: 'Sylhet', dist: 'Sylhet' }
  ];

  const demoUserIds = {};
  for (const u of demoUsers) {
    let row = await db.queryOne('SELECT id FROM users WHERE email = ?', [u.email]);
    if (!row) {
      const hash = await bcrypt.hash(u.password, 10);
      const res = await db.execute(
        `INSERT INTO users (role_id, full_name, email, phone, password_hash, user_verification_status, is_email_verified, is_phone_verified, account_status, is_demo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 1)`,
        [roleMap.user, u.full_name, u.email, u.phone, hash, u.status, u.ev, u.pv]
      );
      row = { id: res.insertId };
      const distInfo = distMap[u.dist];
      await db.execute(
        `INSERT IGNORE INTO user_profiles (user_id, division_id, district_id, preferred_language, trust_score)
         VALUES (?, ?, ?, 'en', 75)`,
        [row.id, divMap[u.div], distInfo ? distInfo.id : null]
      );
    }
    demoUserIds[u.email] = row.id;
  }

  // Only seed sample reports once (idempotency check)
  const existingDemoReports = await db.queryOne('SELECT COUNT(*) AS cnt FROM lost_reports WHERE is_demo = 1');
  if (Number(existingDemoReports.cnt) === 0) {
    const today = new Date();
    const daysAgo = (n) => new Date(today.getTime() - n * 86400000).toISOString().slice(0, 10);

    // Demo Lost Report 1: Black Samsung Galaxy A54 in Faridpur Bus Terminal
    const lost1Item = await db.execute(
      `INSERT INTO items (category_id, item_name, brand, model, color, description, unique_characteristics)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        catMap['mobile-phones'],
        'Black Samsung Galaxy A54 Smartphone',
        'Samsung',
        'Galaxy A54',
        'Black',
        'Lost my matte black Samsung Galaxy A54 smartphone with a dark silicone back cover while boarding a bus near Faridpur Bus Terminal.',
        'Tiny crack on bottom-left screen protector, blue university sticker inside transparent edge of case'
      ]
    );
    const lost1Case = await caseIdService.generateCaseId();
    const lost1Res = await db.execute(
      `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, latitude, longitude, lost_date, lost_time, report_status, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1)`,
      [
        lost1Case,
        demoUserIds['tanvir.demo@lostfinder.bd'],
        lost1Item.insertId,
        divMap.Dhaka,
        distMap.Faridpur.id,
        upazilaMap['Faridpur:Faridpur Sadar'],
        'Near Faridpur Bus Terminal Ticket Counter',
        23.6075,
        89.8432,
        daysAgo(3),
        '18:30'
      ]
    );

    // Demo Found Report 1 (Strong match for Lost Report 1!)
    const found1Item = await db.execute(
      `INSERT INTO items (category_id, item_name, brand, model, color, description)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        catMap['mobile-phones'],
        'Samsung Galaxy A54 Phone',
        'Samsung',
        'Galaxy A54',
        'Black',
        'Found a black Samsung smartphone in a silicone cover near the waiting bench at Faridpur Bus Terminal. Kept safely for the rightful owner.'
      ]
    );
    const found1Case = await caseIdService.generateCaseId();
    const found1Res = await db.execute(
      `INSERT INTO found_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, latitude, longitude, found_date, found_time, report_status, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1)`,
      [
        found1Case,
        demoUserIds['nusrat.demo@lostfinder.bd'],
        found1Item.insertId,
        divMap.Dhaka,
        distMap.Faridpur.id,
        upazilaMap['Faridpur:Faridpur Sadar'],
        'Faridpur Bus Terminal Waiting Area',
        23.6071,
        89.8428,
        daysAgo(3),
        '19:15'
      ]
    );
    await db.execute(
      `INSERT INTO private_item_details (found_report_id, hidden_characteristics_encrypted, private_markings_encrypted, serial_or_imei_encrypted, internal_details_encrypted)
       VALUES (?, ?, ?, ?, ?)`,
      [
        found1Res.insertId,
        privacyService.encryptText('Small crack at bottom-left of screen protector'),
        privacyService.encryptText('Blue university sticker tucked inside back cover'),
        privacyService.encryptText('IMEI ends in 48291'),
        privacyService.encryptText('Lock screen wallpaper shows Sundarbans river boat')
      ]
    );
    await db.execute(
      `INSERT INTO verification_questions (found_report_id, question_text, expected_answer_encrypted, created_by)
       VALUES (?, ?, ?, ?), (?, ?, ?, ?)`,
      [
        found1Res.insertId,
        'What sticker or item is tucked inside the back cover of the phone?',
        privacyService.encryptText('Blue university sticker'),
        demoUserIds['nusrat.demo@lostfinder.bd'],
        found1Res.insertId,
        'What is shown on the lock screen wallpaper?',
        privacyService.encryptText('Sundarbans river boat'),
        demoUserIds['nusrat.demo@lostfinder.bd']
      ]
    );

    // Demo Lost Report 2: Brown Leather Wallet in Dhanmondi Dhaka
    const lost2Item = await db.execute(
      `INSERT INTO items (category_id, item_name, brand, model, color, description, unique_characteristics)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        catMap.wallets,
        'Brown Apex Leather Bi-Fold Wallet',
        'Apex',
        'Classic Bi-Fold',
        'Brown',
        'Misplaced my brown leather wallet after paying for a rickshaw near Dhanmondi 27 and Satmasjid Road. Contains important university library card.',
        'Embossed initials T.R. on the inside corner, slight stitching fray near coin pocket'
      ]
    );
    const lost2Case = await caseIdService.generateCaseId();
    await db.execute(
      `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, latitude, longitude, lost_date, lost_time, report_status, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1)`,
      [
        lost2Case,
        demoUserIds['tanvir.demo@lostfinder.bd'],
        lost2Item.insertId,
        divMap.Dhaka,
        distMap.Dhaka.id,
        upazilaMap['Dhaka:Dhanmondi'],
        'Dhanmondi 27 Satmasjid Road',
        23.7511,
        90.3735,
        daysAgo(2),
        '15:00'
      ]
    );

    // Demo Found Report 2: Navy Backpack in Chattogram GEC Circle
    const found2Item = await db.execute(
      `INSERT INTO items (category_id, item_name, brand, model, color, description)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        catMap.bags,
        'Navy Blue Laptop Backpack',
        'Dell',
        'Essential 15',
        'Blue',
        'Found a navy blue laptop backpack left on a tea stall bench near GEC Circle, Chattogram. Contains academic notebooks and a charger.'
      ]
    );
    const found2Case = await caseIdService.generateCaseId();
    const found2Res = await db.execute(
      `INSERT INTO found_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, latitude, longitude, found_date, found_time, report_status, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1)`,
      [
        found2Case,
        demoUserIds['kamrul.demo@lostfinder.bd'],
        found2Item.insertId,
        divMap.Chattogram,
        distMap.Chattogram.id,
        upazilaMap['Chattogram:Panchlaish'],
        'GEC Circle Main Road, Panchlaish',
        22.3591,
        91.8215,
        daysAgo(1),
        '11:30'
      ]
    );
    await db.execute(
      `INSERT INTO private_item_details (found_report_id, hidden_characteristics_encrypted, internal_details_encrypted)
       VALUES (?, ?, ?)`,
      [
        found2Res.insertId,
        privacyService.encryptText('Keychain with brass compass attached to inner zipper'),
        privacyService.encryptText('Engineering mechanics notebook with name written on page 1')
      ]
    );
    await db.execute(
      `INSERT INTO verification_questions (found_report_id, question_text, expected_answer_encrypted, created_by)
       VALUES (?, ?, ?, ?)`,
      [
        found2Res.insertId,
        'What specific keychain is attached to the inner compartment zipper?',
        privacyService.encryptText('Brass compass keychain'),
        demoUserIds['kamrul.demo@lostfinder.bd']
      ]
    );

    // Demo Lost Report 3: Silver HP Laptop in Sylhet Zindabazar
    const lost3Item = await db.execute(
      `INSERT INTO items (category_id, item_name, brand, model, color, description, unique_characteristics)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        catMap.laptops,
        'Silver HP Pavilion 15 Laptop',
        'HP',
        'Pavilion 15',
        'Silver',
        'Left my silver HP Pavilion 15 laptop sleeve inside a CNG auto-rickshaw traveling from Zindabazar to Amberkhana, Sylhet.',
        'Green SUST CSE sticker near trackpad, slight scratch on top aluminum lid'
      ]
    );
    const lost3Case = await caseIdService.generateCaseId();
    await db.execute(
      `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, latitude, longitude, lost_date, lost_time, report_status, is_demo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1)`,
      [
        lost3Case,
        demoUserIds['farhana.demo@lostfinder.bd'],
        lost3Item.insertId,
        divMap.Sylhet,
        distMap.Sylhet.id,
        upazilaMap['Sylhet:Sylhet Sadar'],
        'Zindabazar to Amberkhana Route',
        24.8968,
        91.8697,
        daysAgo(4),
        '17:45'
      ]
    );

    // Run real matching engine on the seeded lost report!
    await matchingService.evaluateMatchesForReport('lost', lost1Res.insertId, { notify: true, minScore: 40 });

    // Seed one sample verified-organization application (pending admin approval — NEVER auto-verified!)
    await db.execute(
      `INSERT INTO organizations (name, org_type, registration_number, division_id, district_id, contact_email, contact_phone, evidence_notes, verification_status)
       VALUES (?, 'university', 'ORG-DU-DEMO-01', ?, ?, 'lostdesk@du.demo.bd', '+8801700000999', 'Demo institutional partner application awaiting administrator verification.', 'pending')`,
      ['Dhaka University Central Lost & Found Desk (Demo Application)', divMap.Dhaka, distMap.Dhaka.id]
    );
  }

  if (!silent) {
    console.log('[Seed] LostFinder Bangladesh database seeded successfully (all 8 divisions, 64 districts, 16 categories, admin + clearly marked demo records).');
  }

  return { adminId, demoUserIds };
}

if (require.main === module) {
  seedDatabase()
    .then(async () => {
      await db.closeDatabase();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[Seed] Error:', err);
      await db.closeDatabase();
      process.exit(1);
    });
}

module.exports = { seedDatabase, CATEGORIES, ROLES };
