'use strict';

const db = require('../config/database');
const env = require('../config/environment');
const privacyService = require('./privacyService');
const textMatching = require('./ai/textMatchingService');

/**
 * Recommends potentially relevant public Lost or Found reports to a signed-in user
 * based on their own active reports and saved watchlist categories/districts.
 *
 * Strictly returns privacy-serialized public reports only — never leaks another user's private fields.
 */
async function getRecommendationsForUser(userId, limit = 6) {
  const safeLimit = Math.max(1, Math.min(12, Number(limit) || 6));
  const excludeDemo = env.isProd || process.env.NODE_ENV === 'production';
  const demoFilter = excludeDemo ? 'AND r.is_demo = 0' : '';

  const [userLost] = await db.query(
    `SELECT lr.id, lr.district_id, i.category_id, i.item_name, i.brand, i.color, i.description
     FROM lost_reports lr
     JOIN items i ON lr.item_id = i.id
     WHERE lr.user_id = ? AND lr.deleted_at IS NULL AND lr.report_status IN ('published','matched','under_verification')
     ORDER BY lr.created_at DESC LIMIT 5`,
    [userId]
  );

  const [userFound] = await db.query(
    `SELECT fr.id, fr.district_id, i.category_id, i.item_name, i.brand, i.color, i.description
     FROM found_reports fr
     JOIN items i ON fr.item_id = i.id
     WHERE fr.user_id = ? AND fr.deleted_at IS NULL AND fr.report_status IN ('published','matched','under_verification')
     ORDER BY fr.created_at DESC LIMIT 5`,
    [userId]
  );

  let savedRows = [];
  try {
    const [sr] = await db.query(
      'SELECT report_type, report_id FROM saved_items WHERE user_id = ? ORDER BY created_at DESC LIMIT 10',
      [userId]
    );
    savedRows = sr;
  } catch (_) {
    savedRows = [];
  }

  const targetCategories = new Set();
  const targetDistricts = new Set();
  const seedConcepts = new Set();

  for (const r of [...userLost, ...userFound]) {
    if (r.category_id) targetCategories.add(Number(r.category_id));
    if (r.district_id) targetDistricts.add(Number(r.district_id));
    for (const c of (textMatching.extractTokensAndConcepts(`${r.item_name} ${r.brand || ''} ${r.color || ''} ${r.description || ''}`).concepts || [])) {
      seedConcepts.add(c);
    }
  }

  // If user has Lost reports, recommend matching Found reports; if Found reports, recommend Lost reports; otherwise both
  const wantFound = userLost.length > 0 || (userFound.length === 0 && savedRows.length > 0);
  const wantLost = userFound.length > 0 || (userLost.length === 0 && savedRows.length > 0);

  if (!wantFound && !wantLost) return [];

  const candidates = [];

  const fetchCandidates = async (reportType) => {
    const isLost = reportType === 'lost';
    const table = isLost ? 'lost_reports' : 'found_reports';
    const dateCol = isLost ? 'lost_date' : 'found_date';
    const timeCol = isLost ? 'lost_time' : 'found_time';
    const catList = Array.from(targetCategories);
    const params = [userId];
    let catClause = '';
    if (catList.length > 0) {
      catClause = `AND i.category_id IN (${catList.map(() => '?').join(',')})`;
      params.push(...catList);
    }

    const [rows] = await db.query(
      `SELECT r.id, r.case_id, r.item_id, r.division_id, r.district_id, r.upazila_id, r.local_area_id,
              r.approximate_location, r.latitude, r.longitude, r.${dateCol} AS event_date, r.${timeCol} AS event_time,
              r.report_status, r.created_at, r.updated_at,
              i.category_id, i.item_name, i.brand, i.model, i.color, i.description,
              c.name AS category_name, c.icon AS category_icon,
              dv.name AS division_name, ds.name AS district_name, up.name AS upazila_name,
              usr.full_name AS reporter_name, usr.is_phone_verified AS reporter_phone_verified, usr.is_email_verified AS reporter_email_verified,
              (SELECT filename FROM item_images ii WHERE ii.report_type = '${reportType}' AND ii.report_id = r.id AND ii.storage_zone = 'public' ORDER BY ii.id ASC LIMIT 1) AS cover_image
       FROM ${table} r
       JOIN items i ON r.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN divisions dv ON r.division_id = dv.id
       JOIN districts ds ON r.district_id = ds.id
       LEFT JOIN upazilas up ON r.upazila_id = up.id
       JOIN users usr ON r.user_id = usr.id
       WHERE r.deleted_at IS NULL
         AND r.user_id <> ?
         AND r.report_status IN ('published','matched')
         ${demoFilter}
         ${catClause}
       ORDER BY r.created_at DESC
       LIMIT 25`,
      params
    );

    for (const row of rows) {
      let score = 15;
      const reasons = [];
      if (targetCategories.has(Number(row.category_id))) {
        score += 30;
        reasons.push('Same category');
      }
      if (targetDistricts.has(Number(row.district_id))) {
        score += 25;
        reasons.push(`Same district (${row.district_name})`);
      }
      const concepts = new Set(textMatching.extractTokensAndConcepts(`${row.item_name} ${row.brand || ''} ${row.color || ''} ${row.description || ''}`).concepts || []);
      let overlap = 0;
      for (const c of concepts) {
        if (seedConcepts.has(c)) overlap += 1;
      }
      if (overlap > 0) {
        score += Math.min(30, overlap * 10);
        reasons.push('Similar item attributes');
      }

      candidates.push({
        ...privacyService.serializePublicReport(
          { ...row, lost_date: row.event_date, found_date: row.event_date, lost_time: row.event_time, found_time: row.event_time },
          reportType
        ),
        cover_image: row.cover_image || null,
        recommendation_score: Math.min(100, score),
        recommendation_reason: reasons.join(' • ') || 'Recent community report'
      });
    }
  };

  if (wantFound) await fetchCandidates('found');
  if (wantLost) await fetchCandidates('lost');

  candidates.sort((a, b) => b.recommendation_score - a.recommendation_score);
  return candidates.slice(0, safeLimit);
}

module.exports = { getRecommendationsForUser };
