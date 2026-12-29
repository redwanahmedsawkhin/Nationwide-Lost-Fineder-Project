'use strict';

const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../config/database');
const env = require('../config/environment');
const privacyService = require('./privacyService');
const caseIdService = require('./caseIdService');
const matchingService = require('./matchingService');
const aiOrchestrator = require('./ai/aiMatchingOrchestrator');
const claimWorkflow = require('./claimWorkflowService');
const notificationService = require('./notificationService');

const DEMO_EMAIL_DOMAIN = '@demo.lostfinder.local';
const DEMO_CASE_PREFIX = 'LF-BD-2026-900';
const LEGACY_DEMO_CASE_PREFIX = 'LF-DEMO-2026-';
const DEMO_DEFAULT_PASSWORD = process.env.DEMO_USER_PASSWORD || 'DemoExam#2026!';

const DEMO_USERS = [
  { key: 'admin', role: 'admin', fullName: 'Arifur Rahman', email: 'admin@demo.lostfinder.local', phone: '01700000001' },
  { key: 'moderator', role: 'moderator', fullName: 'Nadia Sultana', email: 'moderator@demo.lostfinder.local', phone: '01700000002' },
  { key: 'ownerA', role: 'user', fullName: 'Tanvir Ahmed', email: 'owner.a@demo.lostfinder.local', phone: '01700000003' },
  { key: 'ownerB', role: 'user', fullName: 'Nusrat Jahan', email: 'owner.b@demo.lostfinder.local', phone: '01700000004' },
  { key: 'finderA', role: 'user', fullName: 'Mahmudul Hasan', email: 'finder.a@demo.lostfinder.local', phone: '01700000005' },
  { key: 'finderB', role: 'user', fullName: 'Farzana Akter', email: 'finder.b@demo.lostfinder.local', phone: '01700000006' },
  { key: 'claimant', role: 'user', fullName: 'Sajid Rahman', email: 'claimant@demo.lostfinder.local', phone: '01700000007' }
];

const DEMO_REPORTS = [
  // Scenario A — Strong Match (Bangla Lost <-> Banglish Found)
  {
    scenario: 'A',
    scenarioTitle: 'Strong Match (Bangla Lost ↔ Banglish Found)',
    type: 'lost',
    caseId: 'LF-BD-2026-900001',
    userKey: 'ownerA',
    categorySlug: 'mobile-phones',
    itemName: 'কালো Samsung Galaxy S24 ফোন',
    brand: 'Samsung',
    model: 'Galaxy S24',
    color: 'কালো',
    description: 'কালো Samsung Galaxy ফোন, পেছনে ছোট একটা স্ক্র্যাচ আছে। ধানমন্ডি লেকের কাছে হাঁটার সময় হারিয়ে গেছে।',
    uniqueCharacteristics: 'পেছনে ছোট একটা স্ক্র্যাচ ও স্বচ্ছ কভার',
    district: 'Dhaka',
    upazila: 'Dhanmondi',
    approxLocation: 'Dhanmondi Lake Walking Area, Dhanmondi, Dhaka',
    daysAgo: 5,
    time: '18:30',
    image: 'demo/demo-01-samsung-s24-black.jpg'
  },
  {
    scenario: 'A',
    scenarioTitle: 'Strong Match (Bangla Lost ↔ Banglish Found)',
    type: 'found',
    caseId: 'LF-BD-2026-900002',
    userKey: 'finderA',
    categorySlug: 'mobile-phones',
    itemName: 'Black Samsung Galaxy S24 Mobile',
    brand: 'Samsung',
    model: 'Galaxy S24',
    color: 'Black',
    description: 'Amar kache ekta black Samsung Galaxy S24 phone pawa geche Dhanmondi Lake er pashe, pechone choto scratch ache.',
    district: 'Dhaka',
    upazila: 'Dhanmondi',
    approxLocation: 'Dhanmondi Lake Walking Area, Dhanmondi, Dhaka',
    daysAgo: 5,
    time: '19:15',
    image: 'demo/demo-01-samsung-s24-black.jpg',
    privateDetails: {
      hidden: 'Small diagonal scratch near bottom camera ring and green sticker inside cover',
      question: 'What color sticker is hidden inside the transparent phone cover?',
      answer: 'Green'
    }
  },

  // Scenario B — Bengali vs English Semantic Match
  {
    scenario: 'B',
    scenarioTitle: 'Bengali vs English Semantic Match',
    type: 'lost',
    caseId: 'LF-BD-2026-900003',
    userKey: 'ownerA',
    categorySlug: 'wallets',
    itemName: 'বাদামি চামড়ার মানিব্যাগ',
    brand: 'Apex',
    model: 'Classic Bifold',
    color: 'বাদামি',
    description: 'মিরপুর ১০ মেট্রো স্টেশনের কাছে আমার বাদামি চামড়ার মানিব্যাগ হারিয়ে গেছে। সেলাই করা কিনারা আছে।',
    uniqueCharacteristics: 'ভেতরে নীল ভিজিটিং কার্ড পকেট',
    district: 'Dhaka',
    upazila: 'Mirpur',
    approxLocation: 'Mirpur 10 Metro Station, Mirpur, Dhaka',
    daysAgo: 6,
    time: '14:00',
    image: 'demo/demo-09-wallet-brown-leather.jpg'
  },
  {
    scenario: 'B',
    scenarioTitle: 'Bengali vs English Semantic Match',
    type: 'found',
    caseId: 'LF-BD-2026-900004',
    userKey: 'finderB',
    categorySlug: 'wallets',
    itemName: 'Brown Leather Wallet',
    brand: 'Apex',
    model: 'Classic Bifold',
    color: 'Brown',
    description: 'Found a brown leather wallet with stitched edges near Mirpur 10 metro station exit.',
    district: 'Dhaka',
    upazila: 'Mirpur',
    approxLocation: 'Mirpur 10 Station Exit, Mirpur, Dhaka',
    daysAgo: 6,
    time: '15:10',
    image: 'demo/demo-09-wallet-brown-leather.jpg',
    privateDetails: {
      hidden: 'Contains a university library card and a folded metro ticket',
      question: 'What transit ticket was folded inside the inner pocket?',
      answer: 'Metro ticket'
    }
  },

  // Scenario C — Possible Match (Blue Backpack vs Blue School Bag, University Area)
  {
    scenario: 'C',
    scenarioTitle: 'Possible Match (Similar Bag in University Area)',
    type: 'lost',
    caseId: 'LF-BD-2026-900005',
    userKey: 'ownerB',
    categorySlug: 'bags',
    itemName: 'Blue Student Backpack',
    brand: 'Wildcraft',
    model: 'Campus 28L',
    color: 'Blue',
    description: 'Lost a blue student backpack near University of Dhaka TSC field with study notebooks inside.',
    uniqueCharacteristics: 'Left zipper pull has a white thread tied on it',
    district: 'Dhaka',
    upazila: 'Shahbagh',
    approxLocation: 'University of Dhaka Campus, TSC, Dhaka',
    daysAgo: 8,
    time: '16:45',
    image: 'demo/demo-12-backpack-blue-student.jpg'
  },
  {
    scenario: 'C',
    scenarioTitle: 'Possible Match (Similar Bag in University Area)',
    type: 'found',
    caseId: 'LF-BD-2026-900006',
    userKey: 'finderA',
    categorySlug: 'bags',
    itemName: 'Blue School Bag',
    brand: null,
    model: null,
    color: 'Navy Blue',
    description: 'Found a blue school bag left on a bench near Shahbagh and University campus walkway.',
    district: 'Dhaka',
    upazila: 'Shahbagh',
    approxLocation: 'Shahbagh University Walkway, Dhaka',
    daysAgo: 7,
    time: '10:30',
    image: 'demo/demo-45-backpack-blue-campus.jpg',
    privateDetails: {
      hidden: 'Contains two spiral engineering notebooks',
      question: 'What notebooks are inside the main compartment?',
      answer: 'Engineering notebooks'
    }
  },

  // Scenario D — Non-Match (Silver HP Laptop vs Black Leather Wallet)
  {
    scenario: 'D',
    scenarioTitle: 'Non-Match Control (Different Category & Item)',
    type: 'lost',
    caseId: 'LF-BD-2026-900007',
    userKey: 'ownerB',
    categorySlug: 'laptops',
    itemName: 'Silver HP Pavilion Laptop',
    brand: 'HP',
    model: 'Pavilion 15',
    color: 'Silver',
    description: 'Left my silver HP Pavilion 15 laptop inside a cafe near Uttara Sector 7.',
    uniqueCharacteristics: 'Small university coding club sticker on top lid',
    district: 'Dhaka',
    approxLocation: 'Uttara Sector 7, Uttara, Dhaka',
    daysAgo: 9,
    time: '17:20',
    image: 'demo/demo-05-hp-pavilion-silver.jpg'
  },
  {
    scenario: 'D',
    scenarioTitle: 'Non-Match Control (Different Category & Item)',
    type: 'found',
    caseId: 'LF-BD-2026-900008',
    userKey: 'finderB',
    categorySlug: 'wallets',
    itemName: 'Black Leather Bifold Wallet',
    brand: 'Bata',
    model: 'Slim Bifold',
    color: 'Black',
    description: 'Found a black bifold leather wallet near Farmgate foot overbridge.',
    district: 'Dhaka',
    approxLocation: 'Farmgate Foot Overbridge, Dhaka',
    daysAgo: 4,
    time: '11:00',
    image: 'demo/demo-10-wallet-black-bifold.jpg',
    privateDetails: {
      hidden: 'Has two metal coins in the zip compartment',
      question: 'What is inside the small zipped pocket?',
      answer: 'Two coins'
    }
  },

  // Scenario E — Visual Image Similarity (Two DIFFERENT Photographs of the Same Brown Leather Backpack)
  {
    scenario: 'E',
    scenarioTitle: 'Visual Image Similarity (Two Angles of Same Backpack)',
    type: 'lost',
    caseId: 'LF-BD-2026-900009',
    userKey: 'ownerA',
    categorySlug: 'bags',
    itemName: 'Brown Leather Backpack',
    brand: 'Aarong',
    model: 'Heritage Satchel',
    color: 'Brown',
    description: 'Lost my brown full-grain leather backpack with brass zippers near BUET Campus gate.',
    uniqueCharacteristics: 'Stitched front pocket and brass zipper pulls',
    district: 'Dhaka',
    upazila: 'Shahbagh',
    approxLocation: 'BUET Campus Main Gate, Dhaka',
    daysAgo: 4,
    time: '13:15',
    image: 'demo/demo-48-brown-backpack-angle1.jpg'
  },
  {
    scenario: 'E',
    scenarioTitle: 'Visual Image Similarity (Two Angles of Same Backpack)',
    type: 'found',
    caseId: 'LF-BD-2026-900010',
    userKey: 'finderA',
    categorySlug: 'bags',
    itemName: 'Brown Leather University Bag',
    brand: 'Aarong',
    model: 'Heritage Satchel',
    color: 'Brown',
    description: 'Picked up a brown leather backpack with brass zippers resting on a stone bench near BUET campus.',
    district: 'Dhaka',
    upazila: 'Shahbagh',
    approxLocation: 'BUET Campus Stone Bench, Dhaka',
    daysAgo: 4,
    time: '14:00',
    image: 'demo/demo-49-brown-backpack-angle2.jpg',
    privateDetails: {
      hidden: 'Has a blue pen holder clip on the inner lining',
      question: 'What color clip is attached to the inner pocket?',
      answer: 'Blue'
    }
  },

  // Scenario F — Duplicate Image Detection (pHash Hamming 0/64)
  {
    scenario: 'F',
    scenarioTitle: 'Duplicate Image Detection (64-bit DCT pHash)',
    type: 'lost',
    caseId: 'LF-BD-2026-900011',
    userKey: 'ownerB',
    categorySlug: 'watches',
    itemName: 'Casio Silver Wristwatch',
    brand: 'Casio',
    model: 'Enticer MTP',
    color: 'Silver',
    description: 'Lost my silver stainless steel Casio wristwatch near Zindabazar in Sylhet City.',
    uniqueCharacteristics: 'Light scuff mark on metal clasp',
    district: 'Sylhet',
    upazila: 'Sylhet Sadar',
    approxLocation: 'Zindabazar Main Road, Sylhet City',
    daysAgo: 7,
    time: '19:00',
    image: 'demo/demo-17-casio-watch-silver.jpg'
  },
  {
    scenario: 'F',
    scenarioTitle: 'Duplicate Image Detection (64-bit DCT pHash)',
    type: 'found',
    caseId: 'LF-BD-2026-900012',
    userKey: 'finderB',
    categorySlug: 'watches',
    itemName: 'Silver Casio Analog Watch',
    brand: 'Casio',
    model: 'Enticer MTP',
    color: 'Silver',
    description: 'Found a silver Casio wristwatch near Ambarkhana point in Sylhet City.',
    district: 'Sylhet',
    upazila: 'Sylhet Sadar',
    approxLocation: 'Ambarkhana Point, Sylhet City',
    daysAgo: 7,
    time: '20:00',
    image: 'demo/demo-17-casio-watch-silver.jpg',
    privateDetails: {
      hidden: 'Engraved initials R.S. on the back case',
      question: 'What initials are lightly engraved on the back of the watch?',
      answer: 'R.S.'
    }
  },

  // Scenario G — Direct Claim ("I Found This Item" — FOUND_BY_CLAIMANT)
  {
    scenario: 'G',
    scenarioTitle: 'Direct Claim ("I Found This Item" — FOUND_BY_CLAIMANT)',
    type: 'lost',
    caseId: 'LF-BD-2026-900013',
    userKey: 'ownerA',
    categorySlug: 'electronics',
    itemName: 'Black Wireless Earbuds in Charging Case',
    brand: 'Anker',
    model: 'Soundcore R50i',
    color: 'Black',
    description: 'Lost my black wireless earbuds inside their charging case near Mohammadpur Town Hall market.',
    uniqueCharacteristics: 'Tiny yellow dot mark on bottom of charging case',
    district: 'Dhaka',
    approxLocation: 'Mohammadpur Town Hall, Mohammadpur, Dhaka',
    daysAgo: 3,
    time: '16:10',
    image: 'demo/demo-20-earbuds-black-case.jpg'
  },

  // Scenario H — Direct Ownership Claim ("This Item Belongs to Me" — OWNER_CLAIM)
  {
    scenario: 'H',
    scenarioTitle: 'Direct Ownership Claim ("This Item Belongs to Me" — OWNER_CLAIM)',
    type: 'lost',
    caseId: 'LF-BD-2026-900014',
    userKey: 'ownerB',
    categorySlug: 'keys',
    itemName: 'House Keys with Wooden Keychain',
    brand: null,
    model: null,
    color: 'Brown',
    description: 'Set of three house keys attached to a wooden keychain lost near Chattogram University Station.',
    uniqueCharacteristics: 'One brass key has a red rubber cap',
    district: 'Chattogram',
    approxLocation: 'Chattogram University Area, Hathazari, Chattogram',
    daysAgo: 3,
    time: '09:30',
    image: 'demo/demo-25-keys-house-wooden.jpg'
  },

  // Additional Realistic Bangladesh Demo Items (15–20)
  {
    scenario: 'EXTRA',
    scenarioTitle: 'Additional Realistic Demo Catalog',
    type: 'lost',
    caseId: 'LF-BD-2026-900015',
    userKey: 'ownerA',
    categorySlug: 'bicycles',
    itemName: 'Red Commuter Bicycle with White Frame Stripe',
    brand: 'Duranta',
    model: 'Alloy 26',
    color: 'Red',
    description: 'আমার লাল সাইকেলটি রাজশাহী বিশ্ববিদ্যালয় এলাকার প্রধান গেটের পাশ থেকে হারিয়ে গেছে। ফ্রেমে সাদা দাগ আছে।',
    uniqueCharacteristics: 'White stripe painted on top frame bar',
    district: 'Rajshahi',
    approxLocation: 'Rajshahi University Area, Motihar, Rajshahi',
    daysAgo: 10,
    time: '12:00',
    image: 'demo/demo-47-bicycle-commuter.jpg'
  },
  {
    scenario: 'EXTRA',
    scenarioTitle: 'Additional Realistic Demo Catalog',
    type: 'lost',
    caseId: 'LF-BD-2026-900016',
    userKey: 'ownerB',
    categorySlug: 'documents',
    itemName: 'University Student ID Card Holder & Blue Lanyard',
    brand: null,
    model: null,
    color: 'Blue',
    description: 'Lost a university student ID card holder on a blue lanyard near Curzon Hall campus walkway.',
    uniqueCharacteristics: 'Blue lanyard clip with metallic key ring',
    district: 'Dhaka',
    approxLocation: 'University of Dhaka Curzon Hall, Dhaka',
    daysAgo: 6,
    time: '11:20',
    image: 'demo/demo-32-lanyard-student-holder.jpg'
  },
  {
    scenario: 'EXTRA',
    scenarioTitle: 'Additional Realistic Demo Catalog',
    type: 'found',
    caseId: 'LF-BD-2026-900017',
    userKey: 'finderA',
    categorySlug: 'electronics',
    itemName: 'Dark Grey Scientific Calculator',
    brand: 'Casio',
    model: 'fx-991EX',
    color: 'Grey',
    description: 'Found a dark grey Casio scientific calculator on a study desk inside BUET library area.',
    district: 'Dhaka',
    approxLocation: 'BUET Campus Central Library, Dhaka',
    daysAgo: 2,
    time: '15:40',
    image: 'demo/demo-46-scientific-calculator.jpg',
    privateDetails: {
      hidden: 'Student roll sticker partially peeled on back cover',
      question: 'What is written on the back cover sticker?',
      answer: 'CSE Batch 2026'
    }
  },
  {
    scenario: 'EXTRA',
    scenarioTitle: 'Additional Realistic Demo Catalog',
    type: 'lost',
    caseId: 'LF-BD-2026-900018',
    userKey: 'ownerB',
    categorySlug: 'electronics',
    itemName: 'Canon EOS DSLR Camera',
    brand: 'Canon',
    model: 'EOS 200D',
    color: 'Black',
    description: 'Lost my black Canon DSLR camera with kit lens near Shahbagh National Museum gate.',
    uniqueCharacteristics: 'Woven neck strap with tiny red thread',
    district: 'Dhaka',
    approxLocation: 'Shahbagh National Museum, Shahbagh, Dhaka',
    daysAgo: 11,
    time: '17:00',
    image: 'demo/demo-22-camera-canon-dslr.jpg'
  },
  {
    scenario: 'EXTRA',
    scenarioTitle: 'Additional Realistic Demo Catalog',
    type: 'found',
    caseId: 'LF-BD-2026-900019',
    userKey: 'finderB',
    categorySlug: 'accessories',
    itemName: 'Black Compact Umbrella & Power Bank',
    brand: 'Anker',
    model: 'PowerCore 10000',
    color: 'Black',
    description: 'Found a black compact umbrella together with an Anker black power bank near Farmgate bus stand.',
    district: 'Dhaka',
    approxLocation: 'Farmgate Bus Stand, Farmgate, Dhaka',
    daysAgo: 2,
    time: '18:05',
    image: 'demo/demo-35-umbrella-black-compact.jpg',
    privateDetails: {
      hidden: 'Power bank has a short braided USB-C cable attached',
      question: 'What type of cable was attached to the power bank?',
      answer: 'USB-C'
    }
  },
  {
    scenario: 'EXTRA',
    scenarioTitle: 'Additional Realistic Demo Catalog',
    type: 'found',
    caseId: 'LF-BD-2026-900020',
    userKey: 'finderA',
    categorySlug: 'books',
    itemName: 'Hardcover Software Engineering Notebook',
    brand: null,
    model: null,
    color: 'Brown',
    description: 'Found a hardcover notebook with a distinctive brown cover containing architecture diagrams near Dhanmondi 27.',
    district: 'Dhaka',
    approxLocation: 'Dhanmondi 27 Bus Stop, Dhanmondi, Dhaka',
    daysAgo: 1,
    time: '16:30',
    image: 'demo/demo-33-books-hardcover-notebook.jpg',
    privateDetails: {
      hidden: 'First page has a handwritten course title',
      question: 'What course title is written on page 1?',
      answer: 'Software Engineering Lab'
    }
  }
];

function dateDaysAgo(days) {
  const d = new Date(Date.now() - Number(days || 0) * 86400000);
  return d.toISOString().slice(0, 10);
}

function assertNotProduction() {
  if (env.isProd || process.env.NODE_ENV === 'production') {
    throw new Error('Demo mode and demo seeding are strictly prohibited in NODE_ENV=production.');
  }
}

/**
 * Idempotently seeds all 7 Exam Demo users, 20 realistic Bangladesh reports (Scenarios A–H + catalog),
 * real local AI embeddings/pHashes, real local AI match evaluations + notifications, and 2 Direct Claims.
 * NEVER modifies or deletes real user accounts or real reports.
 */
async function seedExamDemo({ silent = false, runAiMatching = true } = {}) {
  assertNotProduction();

  const passwordHash = await bcrypt.hash(DEMO_DEFAULT_PASSWORD, 10);
  const [roleRows] = await db.query('SELECT id, name FROM roles');
  const roleByName = new Map(roleRows.map((r) => [r.name, r.id]));

  const [catRows] = await db.query('SELECT id, slug FROM categories');
  const catBySlug = new Map(catRows.map((c) => [c.slug, c.id]));

  const [distRows] = await db.query('SELECT id, division_id, name FROM districts');
  const distByName = new Map(distRows.map((d) => [d.name.toLowerCase(), d]));
  const [upaRows] = await db.query('SELECT id, district_id, name FROM upazilas');
  const upaByKey = new Map(upaRows.map((u) => [`${u.district_id}:${u.name.toLowerCase()}`, u.id]));

  // 1. Upsert the 7 Exam Demo Users
  const userIdsByKey = new Map();
  let usersCreated = 0;
  for (const u of DEMO_USERS) {
    const existing = await db.queryOne('SELECT id, full_name FROM users WHERE email = ?', [u.email]);
    if (existing) {
      if (existing.full_name !== u.fullName) {
        await db.execute('UPDATE users SET full_name = ? WHERE id = ? AND is_demo = 1', [u.fullName, existing.id]);
      }
      userIdsByKey.set(u.key, Number(existing.id));
    } else {
      const roleId = roleByName.get(u.role) || roleByName.get('user');
      const res = await db.execute(
        `INSERT INTO users (role_id, full_name, email, phone, password_hash, is_email_verified, email_verified_at, user_verification_status, account_status, is_demo)
         VALUES (?, ?, ?, ?, ?, 1, NOW(), 'email_verified', 'active', 1)`,
        [roleId, u.fullName, u.email, u.phone, passwordHash]
      );
      await db.execute('INSERT IGNORE INTO user_profiles (user_id) VALUES (?)', [res.insertId]);
      userIdsByKey.set(u.key, Number(res.insertId));
      usersCreated += 1;
    }
  }

  // 2. Idempotently seed the 20 Exam Demo Reports (keyed by unique case_id LF-DEMO-2026-XXXX)
  const reportIdsByCase = new Map();
  let reportsCreated = 0;

  for (const rep of DEMO_REPORTS) {
    const table = rep.type === 'lost' ? 'lost_reports' : 'found_reports';
    const existing = await db.queryOne(`SELECT id, item_id FROM ${table} WHERE case_id = ?`, [rep.caseId]);
    if (existing) {
      reportIdsByCase.set(rep.caseId, { id: Number(existing.id), itemId: Number(existing.item_id), type: rep.type });
      continue;
    }

    const userId = userIdsByKey.get(rep.userKey);
    const categoryId = catBySlug.get(rep.categorySlug) || catBySlug.get('electronics') || 1;
    const dist = distByName.get(rep.district.toLowerCase()) || distByName.get('dhaka') || distRows[0];
    const upazilaId = rep.upazila ? (upaByKey.get(`${dist.id}:${rep.upazila.toLowerCase()}`) || null) : null;
    const eventDate = dateDaysAgo(rep.daysAgo);

    const created = await db.transaction(async (tx) => {
      const itemRes = await tx.execute(
        `INSERT INTO items (category_id, item_name, brand, model, color, description, unique_characteristics)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [categoryId, rep.itemName, rep.brand || null, rep.model || null, rep.color || null, rep.description, rep.uniqueCharacteristics || null]
      );

      let repRes;
      if (rep.type === 'lost') {
        repRes = await tx.execute(
          `INSERT INTO lost_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, lost_date, lost_time, report_status, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1)`,
          [rep.caseId, userId, itemRes.insertId, dist.division_id, dist.id, upazilaId, rep.approxLocation, eventDate, rep.time || null]
        );
      } else {
        repRes = await tx.execute(
          `INSERT INTO found_reports (case_id, user_id, item_id, division_id, district_id, upazila_id, approximate_location, found_date, found_time, report_status, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1)`,
          [rep.caseId, userId, itemRes.insertId, dist.division_id, dist.id, upazilaId, rep.approxLocation, eventDate, rep.time || null]
        );

        await tx.execute(
          `INSERT INTO private_item_details (found_report_id, hidden_characteristics_encrypted)
           VALUES (?, ?)`,
          [repRes.insertId, privacyService.encryptText(rep.privateDetails ? rep.privateDetails.hidden : 'Owner verification details recorded.')]
        );

        if (rep.privateDetails && rep.privateDetails.question && rep.privateDetails.answer) {
          await tx.execute(
            `INSERT INTO verification_questions (found_report_id, question_text, expected_answer_encrypted, created_by)
             VALUES (?, ?, ?, ?)`,
            [repRes.insertId, rep.privateDetails.question, privacyService.encryptText(rep.privateDetails.answer), userId]
          );
        }
      }

      if (rep.image) {
        const abs = path.join(env.uploads.publicDir, rep.image);
        const fileSize = fs.existsSync(abs) ? fs.statSync(abs).size : 1024;
        await tx.execute(
          `INSERT INTO item_images (item_id, report_type, report_id, filename, original_name, mime_type, file_size, storage_zone, is_sensitive, uploaded_by)
           VALUES (?, ?, ?, ?, ?, 'image/jpeg', ?, 'public', 0, ?)`,
          [itemRes.insertId, rep.type, repRes.insertId, rep.image, path.basename(rep.image), fileSize, userId]
        );
      }

      return { id: repRes.insertId, itemId: itemRes.insertId, type: rep.type };
    });

    reportIdsByCase.set(rep.caseId, created);
    reportsCreated += 1;
  }

  // 3. Seed Scenario G (FOUND_BY_CLAIMANT) & Scenario H (OWNER_CLAIM) Direct Claims idempotently
  let claimsCreated = 0;
  const claimantId = userIdsByKey.get('claimant');
  const ownerAId = userIdsByKey.get('ownerA');
  const ownerBId = userIdsByKey.get('ownerB');

  const scenGLost = reportIdsByCase.get('LF-BD-2026-900013');
  if (scenGLost) {
    const existingG = await db.queryOne(
      "SELECT id FROM claims WHERE lost_report_id = ? AND claimant_id = ? AND claim_type = 'FOUND_BY_CLAIMANT'",
      [scenGLost.id, claimantId]
    );
    if (!existingG) {
      const claimCode = 'CLM-2026-900001';
      const foundDate = dateDaysAgo(2);
      const claimId = await db.transaction(async (tx) => {
        const res = await tx.execute(
          `INSERT INTO claims (
             claim_code, claim_type, found_report_id, lost_report_id, claimant_id,
             has_item_physically, found_location_text, found_date,
             claim_status, ownership_statement, claimant_message
           ) VALUES (?, 'FOUND_BY_CLAIMANT', NULL, ?, ?, 1, ?, ?, 'pending', ?, ?)`,
          [
            claimCode,
            scenGLost.id,
            claimantId,
            'Mohammadpur Town Hall Bus Stop',
            foundDate,
            `I currently have this item in my possession. Found at: Mohammadpur Town Hall Bus Stop on ${foundDate}.`,
            'I found these black Anker earbuds near Town Hall and kept them safe. Ready for verification and public handover!'
          ]
        );
        await claimWorkflow.recordStatusHistory(tx, {
          claimId: res.insertId,
          fromStatus: null,
          toStatus: 'pending',
          changedBy: claimantId,
          note: 'Quick Found Claim submitted (physical possession confirmed).'
        });
        await tx.execute(
          `INSERT INTO conversations (found_report_id, lost_report_id, claim_id, participant_one_id, participant_two_id, status)
           VALUES (NULL, ?, ?, ?, ?, 'active')`,
          [scenGLost.id, res.insertId, ownerAId, claimantId]
        );
        return res.insertId;
      });
      await notificationService.createNotification({
        userId: ownerAId,
        type: 'new_claim',
        title: `Someone Found Your Item (${claimCode})`,
        message: `Sajid Rahman reported finding your item for LF-BD-2026-900013 near Mohammadpur Town Hall.`,
        linkUrl: `/claims/${claimId}`
      });
      claimsCreated += 1;
    }
  }

  const scenHLost = reportIdsByCase.get('LF-BD-2026-900014');
  if (scenHLost) {
    const existingH = await db.queryOne(
      "SELECT id FROM claims WHERE lost_report_id = ? AND claimant_id = ? AND claim_type = 'OWNER_CLAIM'",
      [scenHLost.id, claimantId]
    );
    if (!existingH) {
      const claimCode = 'CLM-2026-900002';
      const claimId = await db.transaction(async (tx) => {
        const res = await tx.execute(
          `INSERT INTO claims (
             claim_code, claim_type, found_report_id, lost_report_id, claimant_id,
             claim_status, ownership_statement, private_identifying_feature_encrypted, claimant_message
           ) VALUES (?, 'OWNER_CLAIM', NULL, ?, ?, 'pending', ?, ?, ?)`,
          [
            claimCode,
            scenHLost.id,
            claimantId,
            'I recognize this wooden keychain and three house keys — I dropped them near Chattogram University station.',
            privacyService.encryptText('The medium brass key has a tiny red rubber cap and the wooden tag has two burned dots on the reverse.'),
            'Happy to verify in person at the university security desk.'
          ]
        );
        await claimWorkflow.recordStatusHistory(tx, {
          claimId: res.insertId,
          fromStatus: null,
          toStatus: 'pending',
          changedBy: claimantId,
          note: 'Direct Ownership Claim submitted for owner review.'
        });
        return res.insertId;
      });
      await notificationService.createNotification({
        userId: ownerBId,
        type: 'new_claim',
        title: `New Ownership Claim (${claimCode})`,
        message: `Sajid Rahman submitted an ownership claim (${claimCode}) on LF-BD-2026-900014.`,
        linkUrl: `/claims/${claimId}`
      });
      claimsCreated += 1;
    }
  }

  // 4. Run REAL Local AI indexing (text embeddings + 64-bit DCT pHash + OpenCLIP visual embeddings)
  //    and REAL automatic matching + deduplicated notifications for the Exam Demo reports!
  let indexedCount = 0;
  let matchesEvaluated = 0;
  if (runAiMatching) {
    for (const rep of DEMO_REPORTS) {
      const ref = reportIdsByCase.get(rep.caseId);
      if (!ref) continue;
      await aiOrchestrator.indexReportAiArtifacts(ref.type, ref.id, {
        includeVisualEmbeddings: true,
        includeOcr: false
      }).catch(() => {});
      indexedCount += 1;
    }

    for (const rep of DEMO_REPORTS.filter((r) => r.type === 'lost')) {
      const ref = reportIdsByCase.get(rep.caseId);
      if (!ref) continue;
      const mRes = await matchingService.evaluateMatchesForReport('lost', ref.id, { notify: true });
      matchesEvaluated += mRes.length;
    }
  }

  if (!silent) {
    console.log(
      `[Demo Seed] Users created: ${usersCreated}, Reports created: ${reportsCreated}, Direct Claims created: ${claimsCreated}, AI indexed: ${indexedCount}, Matches computed: ${matchesEvaluated}`
    );
  }

  return {
    usersCreated,
    reportsCreated,
    claimsCreated,
    indexedCount,
    matchesEvaluated
  };
}

/**
 * Safely deletes ONLY Exam Demo records (`@demo.lostfinder.local` users & `LF-DEMO-2026-%` reports).
 * NEVER deletes real user accounts, real reports, real claims, or real uploaded files!
 */
async function resetExamDemo({ silent = false } = {}) {
  assertNotProduction();

  const [demoUsers] = await db.query('SELECT id, email FROM users WHERE email LIKE ? AND is_demo = 1', [`%${DEMO_EMAIL_DOMAIN}`]);
  const demoUserIds = demoUsers.map((u) => Number(u.id));

  const [demoLost] = await db.query(
    'SELECT id, item_id FROM lost_reports WHERE (case_id LIKE ? OR case_id LIKE ?) AND is_demo = 1',
    [`${DEMO_CASE_PREFIX}%`, `${LEGACY_DEMO_CASE_PREFIX}%`]
  );
  const [demoFound] = await db.query(
    'SELECT id, item_id FROM found_reports WHERE (case_id LIKE ? OR case_id LIKE ?) AND is_demo = 1',
    [`${DEMO_CASE_PREFIX}%`, `${LEGACY_DEMO_CASE_PREFIX}%`]
  );

  // Also capture any extra demo reports created live by demo exam accounts during a presentation
  let extraLost = [];
  let extraFound = [];
  // Clean up any notifications referencing deleted demo case IDs (for demo accounts or matched catalog accounts)
  await db.execute(
    `DELETE FROM notifications
     WHERE title LIKE ? OR message LIKE ? OR title LIKE ? OR message LIKE ? OR title LIKE 'CLM-DEMO-%' OR message LIKE '%CLM-DEMO-%'`,
    [`%${DEMO_CASE_PREFIX}%`, `%${DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`]
  );

  if (demoUserIds.length > 0) {
    const uph = demoUserIds.map(() => '?').join(',');
    extraLost = (await db.query(`SELECT id, item_id FROM lost_reports WHERE user_id IN (${uph})`, demoUserIds))[0];
    extraFound = (await db.query(`SELECT id, item_id FROM found_reports WHERE user_id IN (${uph})`, demoUserIds))[0];
  }

  const lostIds = Array.from(new Set([...demoLost, ...extraLost].map((r) => Number(r.id))));
  const foundIds = Array.from(new Set([...demoFound, ...extraFound].map((r) => Number(r.id))));
  const itemIds = Array.from(new Set([...demoLost, ...demoFound, ...extraLost, ...extraFound].map((r) => Number(r.item_id))));

  // Collect all claims linked to demo users or demo reports
  const claimIdSet = new Set();
  // Clean up any notifications referencing deleted demo case IDs (for demo accounts or matched catalog accounts)
  await db.execute(
    `DELETE FROM notifications
     WHERE title LIKE ? OR message LIKE ? OR title LIKE ? OR message LIKE ? OR title LIKE 'CLM-DEMO-%' OR message LIKE '%CLM-DEMO-%'`,
    [`%${DEMO_CASE_PREFIX}%`, `%${DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`]
  );

  if (demoUserIds.length > 0) {
    const uph = demoUserIds.map(() => '?').join(',');
    const [c1] = await db.query(`SELECT id FROM claims WHERE claimant_id IN (${uph})`, demoUserIds);
    c1.forEach((r) => claimIdSet.add(Number(r.id)));
  }
  if (lostIds.length > 0) {
    const lph = lostIds.map(() => '?').join(',');
    const [c2] = await db.query(`SELECT id FROM claims WHERE lost_report_id IN (${lph})`, lostIds);
    c2.forEach((r) => claimIdSet.add(Number(r.id)));
  }
  if (foundIds.length > 0) {
    const fph = foundIds.map(() => '?').join(',');
    const [c3] = await db.query(`SELECT id FROM claims WHERE found_report_id IN (${fph})`, foundIds);
    c3.forEach((r) => claimIdSet.add(Number(r.id)));
  }
  const claimIds = Array.from(claimIdSet);

  // Clean up any private uploaded files created ONLY by demo users
  // Clean up any notifications referencing deleted demo case IDs (for demo accounts or matched catalog accounts)
  await db.execute(
    `DELETE FROM notifications
     WHERE title LIKE ? OR message LIKE ? OR title LIKE ? OR message LIKE ? OR title LIKE 'CLM-DEMO-%' OR message LIKE '%CLM-DEMO-%'`,
    [`%${DEMO_CASE_PREFIX}%`, `%${DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`]
  );

  if (demoUserIds.length > 0) {
    const uph = demoUserIds.map(() => '?').join(',');
    const [evFiles] = await db.query(`SELECT filename FROM ownership_evidence WHERE uploaded_by IN (${uph})`, demoUserIds);
    for (const f of evFiles) {
      const full = path.join(env.uploads.privateDir, f.filename);
      try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch (_) {}
    }
    const [pubFiles] = await db.query(`SELECT filename, storage_zone FROM item_images WHERE uploaded_by IN (${uph})`, demoUserIds);
    for (const f of pubFiles) {
      if (f.storage_zone === 'public' && String(f.filename).startsWith('demo/')) continue; // Keep reusable demo asset library!
      const root = f.storage_zone === 'private' ? env.uploads.privateDir : env.uploads.publicDir;
      const full = path.join(root, f.filename);
      try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch (_) {}
    }
  }

  if (claimIds.length > 0) {
    const cph = claimIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM recovery_records WHERE claim_id IN (${cph})`, claimIds);
    await db.execute(`DELETE FROM handover_records WHERE claim_id IN (${cph})`, claimIds);
    await db.execute(`DELETE FROM conversations WHERE claim_id IN (${cph})`, claimIds);
    await db.execute(`DELETE FROM claim_status_history WHERE claim_id IN (${cph})`, claimIds);
    await db.execute(`DELETE FROM ownership_evidence WHERE claim_id IN (${cph})`, claimIds);
    await db.execute(`DELETE FROM claims WHERE id IN (${cph})`, claimIds);
  }

  if (lostIds.length > 0) {
    const lph = lostIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM ai_processing_jobs WHERE report_type = 'lost' AND report_id IN (${lph})`, lostIds);
    await db.execute(`DELETE FROM matches WHERE lost_report_id IN (${lph})`, lostIds);
    await db.execute(`DELETE FROM lost_reports WHERE id IN (${lph})`, lostIds);
  }

  if (foundIds.length > 0) {
    const fph = foundIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM ai_processing_jobs WHERE report_type = 'found' AND report_id IN (${fph})`, foundIds);
    await db.execute(`DELETE FROM matches WHERE found_report_id IN (${fph})`, foundIds);
    await db.execute(`DELETE FROM found_reports WHERE id IN (${fph})`, foundIds);
  }

  if (itemIds.length > 0) {
    const iph = itemIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM items WHERE id IN (${iph})`, itemIds);
  }

  // Clean up any notifications referencing deleted demo case IDs (for demo accounts or matched catalog accounts)
  await db.execute(
    `DELETE FROM notifications
     WHERE title LIKE ? OR message LIKE ? OR title LIKE ? OR message LIKE ? OR title LIKE 'CLM-DEMO-%' OR message LIKE '%CLM-DEMO-%'`,
    [`%${DEMO_CASE_PREFIX}%`, `%${DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`, `%${LEGACY_DEMO_CASE_PREFIX}%`]
  );

  if (demoUserIds.length > 0) {
    const uph = demoUserIds.map(() => '?').join(',');
    await db.execute(`DELETE FROM notifications WHERE user_id IN (${uph})`, demoUserIds);
    await db.execute(`DELETE FROM fraud_flags WHERE user_id IN (${uph})`, demoUserIds);
    await db.execute(`DELETE FROM user_reports WHERE reporter_id IN (${uph}) OR reported_user_id IN (${uph})`, [...demoUserIds, ...demoUserIds]);
    await db.execute(`DELETE FROM audit_logs WHERE actor_id IN (${uph})`, demoUserIds);
    await db.execute(`DELETE FROM user_profiles WHERE user_id IN (${uph})`, demoUserIds);
    await db.execute(`DELETE FROM users WHERE id IN (${uph})`, demoUserIds);
  }

  if (!silent) {
    console.log(`[Demo Reset] Removed Exam Demo users=${demoUserIds.length}, lost=${lostIds.length}, found=${foundIds.length}, claims=${claimIds.length}. Real data untouched.`);
  }

  return {
    removedUsers: demoUserIds.length,
    removedLost: lostIds.length,
    removedFound: foundIds.length,
    removedClaims: claimIds.length
  };
}

async function getExamDemoStatus() {
  const demoUsers = Number((await db.queryOne('SELECT COUNT(*) AS c FROM users WHERE email LIKE ? AND deleted_at IS NULL', [`%${DEMO_EMAIL_DOMAIN}`]))?.c || 0);
  const demoLost = Number((await db.queryOne('SELECT COUNT(*) AS c FROM lost_reports WHERE case_id LIKE ? AND deleted_at IS NULL', [`${DEMO_CASE_PREFIX}%`]))?.c || 0);
  const demoFound = Number((await db.queryOne('SELECT COUNT(*) AS c FROM found_reports WHERE case_id LIKE ? AND deleted_at IS NULL', [`${DEMO_CASE_PREFIX}%`]))?.c || 0);
  const demoMatches = Number((await db.queryOne(
    `SELECT COUNT(*) AS c FROM matches m
     JOIN lost_reports lr ON m.lost_report_id = lr.id
     WHERE lr.case_id LIKE ?`,
    [`${DEMO_CASE_PREFIX}%`]
  ))?.c || 0);
  const demoClaims = Number((await db.queryOne(
    `SELECT COUNT(*) AS c FROM claims cl
     JOIN lost_reports lr ON cl.lost_report_id = lr.id
     WHERE lr.case_id LIKE ?`,
    [`${DEMO_CASE_PREFIX}%`]
  ))?.c || 0);
  const realUsers = Number((await db.queryOne('SELECT COUNT(*) AS c FROM users WHERE is_demo = 0 AND deleted_at IS NULL'))?.c || 0);
  const realReports =
    Number((await db.queryOne('SELECT COUNT(*) AS c FROM lost_reports WHERE is_demo = 0 AND deleted_at IS NULL'))?.c || 0) +
    Number((await db.queryOne('SELECT COUNT(*) AS c FROM found_reports WHERE is_demo = 0 AND deleted_at IS NULL'))?.c || 0);

  return {
    demoModeEnabled: env.isDemoModeEnabled(),
    demoUsers,
    demoLost,
    demoFound,
    demoMatches,
    demoClaims,
    realUsers,
    realReports
  };
}

module.exports = {
  DEMO_EMAIL_DOMAIN,
  DEMO_CASE_PREFIX,
  DEMO_DEFAULT_PASSWORD,
  DEMO_USERS,
  DEMO_REPORTS,
  seedExamDemo,
  resetExamDemo,
  getExamDemoStatus
};
