'use strict';

const db = require('../config/database');
const env = require('../config/environment');
const demoEnv = require('../services/demoEnvironmentService');
const modelManager = require('../services/ai/modelManager');

async function getDemoCenter(req, res, next) {
  try {
    // Scenario overview is strictly unavailable in production or when local demo mode is disabled
    if (!env.isDemoModeEnabled()) {
      return res.status(404).render('pages/error', {
        title: 'Not Found',
        statusCode: 404,
        message: 'Page not found.'
      });
    }

    const [status, aiHealth] = await Promise.all([
      demoEnv.getExamDemoStatus(),
      modelManager.getSystemHealthSummary()
    ]);

    const [lostReports] = await db.query(
      `SELECT lr.id, lr.case_id, lr.report_status, lr.approximate_location, lr.lost_date,
              i.item_name, i.color, c.name AS category_name, ds.name AS district_name,
              u.full_name AS reporter_name,
              (SELECT filename FROM item_images ii WHERE ii.report_type = 'lost' AND ii.report_id = lr.id AND ii.storage_zone = 'public' ORDER BY ii.id ASC LIMIT 1) AS cover_image
       FROM lost_reports lr
       JOIN items i ON lr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON lr.district_id = ds.id
       JOIN users u ON lr.user_id = u.id
       WHERE lr.case_id LIKE ? AND lr.deleted_at IS NULL
       ORDER BY lr.case_id ASC`,
      [`${demoEnv.DEMO_CASE_PREFIX}%`]
    );

    const [foundReports] = await db.query(
      `SELECT fr.id, fr.case_id, fr.report_status, fr.approximate_location, fr.found_date,
              i.item_name, i.color, c.name AS category_name, ds.name AS district_name,
              u.full_name AS reporter_name,
              (SELECT filename FROM item_images ii WHERE ii.report_type = 'found' AND ii.report_id = fr.id AND ii.storage_zone = 'public' ORDER BY ii.id ASC LIMIT 1) AS cover_image
       FROM found_reports fr
       JOIN items i ON fr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON fr.district_id = ds.id
       JOIN users u ON fr.user_id = u.id
       WHERE fr.case_id LIKE ? AND fr.deleted_at IS NULL
       ORDER BY fr.case_id ASC`,
      [`${demoEnv.DEMO_CASE_PREFIX}%`]
    );

    const [demoMatches] = await db.query(
      `SELECT m.id, m.match_score, m.match_classification, m.semantic_score, m.visual_score,
              m.explanation_text, m.matching_engine_mode, m.notified_at,
              lr.id AS lost_id, lr.case_id AS lost_case_id, li.item_name AS lost_item_name,
              fr.id AS found_id, fr.case_id AS found_case_id, fi.item_name AS found_item_name
       FROM matches m
       JOIN lost_reports lr ON m.lost_report_id = lr.id
       JOIN items li ON lr.item_id = li.id
       JOIN found_reports fr ON m.found_report_id = fr.id
       JOIN items fi ON fr.item_id = fi.id
       WHERE lr.case_id LIKE ? AND fr.case_id LIKE ?
       ORDER BY m.match_score DESC`,
      [`${demoEnv.DEMO_CASE_PREFIX}%`, `${demoEnv.DEMO_CASE_PREFIX}%`]
    );

    const [demoClaims] = await db.query(
      `SELECT cl.id, cl.claim_code, cl.claim_type, cl.claim_status,
              lr.id AS lost_id, lr.case_id AS lost_case_id, li.item_name,
              u.full_name AS claimant_name
       FROM claims cl
       JOIN lost_reports lr ON cl.lost_report_id = lr.id
       JOIN items li ON lr.item_id = li.id
       JOIN users u ON cl.claimant_id = u.id
       WHERE lr.case_id LIKE ?
       ORDER BY cl.id ASC`,
      [`${demoEnv.DEMO_CASE_PREFIX}%`]
    );

    const lostByCase = new Map(lostReports.map((r) => [r.case_id, r]));
    const foundByCase = new Map(foundReports.map((r) => [r.case_id, r]));
    const matchByPair = new Map(demoMatches.map((m) => [`${m.lost_case_id}|${m.found_case_id}`, m]));
    const claimByLostCase = new Map(demoClaims.map((c) => [c.lost_case_id, c]));

    const scenarios = [
      {
        code: 'A',
        title: 'Strong Match (Bangla Lost ↔ Banglish Found)',
        expected: 'Local multilingual AI + image scoring flags a high match & notifies both users.',
        lost: lostByCase.get('LF-BD-2026-900001') || null,
        found: foundByCase.get('LF-BD-2026-900002') || null,
        match: matchByPair.get('LF-BD-2026-900001|LF-BD-2026-900002') || null
      },
      {
        code: 'B',
        title: 'Bengali vs English Cross-Lingual Semantic Match',
        expected: 'Bengali Lost Wallet matches English Found Wallet via local MiniLM + trilingual dictionary.',
        lost: lostByCase.get('LF-BD-2026-900003') || null,
        found: foundByCase.get('LF-BD-2026-900004') || null,
        match: matchByPair.get('LF-BD-2026-900003|LF-BD-2026-900004') || null
      },
      {
        code: 'C',
        title: 'Possible Match (University Area Blue Backpack vs School Bag)',
        expected: 'Suggests a possible match without auto-approving ownership.',
        lost: lostByCase.get('LF-BD-2026-900005') || null,
        found: foundByCase.get('LF-BD-2026-900006') || null,
        match: matchByPair.get('LF-BD-2026-900005|LF-BD-2026-900006') || null
      },
      {
        code: 'D',
        title: 'Non-Match Control (Silver HP Laptop vs Black Wallet)',
        expected: 'Different categories — zero match created and zero match notification sent.',
        lost: lostByCase.get('LF-BD-2026-900007') || null,
        found: foundByCase.get('LF-BD-2026-900008') || null,
        match: matchByPair.get('LF-BD-2026-900007|LF-BD-2026-900008') || null
      },
      {
        code: 'E',
        title: 'Visual Image Similarity (Two Different Photos of Same Backpack)',
        expected: 'Local OpenCLIP ViT-B/32 detects visual similarity across two different camera angles/lighting.',
        lost: lostByCase.get('LF-BD-2026-900009') || null,
        found: foundByCase.get('LF-BD-2026-900010') || null,
        match: matchByPair.get('LF-BD-2026-900009|LF-BD-2026-900010') || null
      },
      {
        code: 'F',
        title: 'Duplicate Image Detection (64-bit DCT pHash)',
        expected: 'Local pHash detects Hamming distance 0/64 duplicate photo signal (never treated as standalone ownership proof).',
        lost: lostByCase.get('LF-BD-2026-900011') || null,
        found: foundByCase.get('LF-BD-2026-900012') || null,
        match: matchByPair.get('LF-BD-2026-900011|LF-BD-2026-900012') || null
      },
      {
        code: 'G',
        title: 'Direct Claim — "I Found This Item" (FOUND_BY_CLAIMANT)',
        expected: 'Quick Found Claim ready for Owner review, More-Info, Accept & Dual-Party Handover.',
        lost: lostByCase.get('LF-BD-2026-900013') || null,
        found: null,
        claim: claimByLostCase.get('LF-BD-2026-900013') || null
      },
      {
        code: 'H',
        title: 'Direct Ownership Claim — "This Item Belongs to Me" (OWNER_CLAIM)',
        expected: 'Ownership Claim with encrypted private identifying feature ready for manual human review.',
        lost: lostByCase.get('LF-BD-2026-900014') || null,
        found: null,
        claim: claimByLostCase.get('LF-BD-2026-900014') || null
      }
    ];

    return res.render('pages/demo-center', {
      title: 'Scenario Overview — LostFinder Bangladesh',
      status,
      aiHealth,
      scenarios,
      lostReports,
      foundReports,
      demoMatches,
      demoClaims
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getDemoCenter };
