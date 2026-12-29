'use strict';

const db = require('../config/database');
const { isAdminRole } = require('../middleware/auth');
const privacyService = require('../services/privacyService');
const { setFlash } = require('../middleware/auth');

async function listMyMatches(req, res, next) {
  try {
    const userId = req.user.id;
    const isAdmin = isAdminRole(req.user);
    const filterBand = String(req.query.band || 'all').toLowerCase();

    const conds = ['lr.deleted_at IS NULL', 'fr.deleted_at IS NULL'];
    const params = [];
    if (!isAdmin) {
      conds.push('(lr.user_id = ? OR fr.user_id = ?)');
      params.push(userId, userId);
    }
    if (['strong_match', 'possible_match', 'low_confidence'].includes(filterBand)) {
      conds.push('m.match_classification = ?');
      params.push(filterBand);
    }

    const [rows] = await db.query(
      `SELECT m.*,
              lr.case_id AS lost_case_id, lr.user_id AS lost_user_id, lr.lost_date, lr.approximate_location AS lost_location,
              li.item_name AS lost_item_name, li.brand AS lost_brand, li.color AS lost_color, lds.name AS lost_district,
              fr.case_id AS found_case_id, fr.user_id AS found_user_id, fr.found_date, fr.approximate_location AS found_location,
              fi.item_name AS found_item_name, fi.brand AS found_brand, fi.color AS found_color, fds.name AS found_district,
              c.name AS category_name,
              (SELECT cl.id FROM claims cl WHERE (cl.match_id = m.id OR (cl.found_report_id = fr.id AND cl.claimant_id = lr.user_id) OR (cl.lost_report_id = lr.id AND cl.found_report_id IS NULL)) ORDER BY cl.id DESC LIMIT 1) AS related_claim_id,
              (SELECT cl.claim_status FROM claims cl WHERE (cl.match_id = m.id OR (cl.found_report_id = fr.id AND cl.claimant_id = lr.user_id) OR (cl.lost_report_id = lr.id AND cl.found_report_id IS NULL)) ORDER BY cl.id DESC LIMIT 1) AS related_claim_status
       FROM matches m
       JOIN lost_reports lr ON m.lost_report_id = lr.id
       JOIN items li ON lr.item_id = li.id
       JOIN districts lds ON lr.district_id = lds.id
       JOIN found_reports fr ON m.found_report_id = fr.id
       JOIN items fi ON fr.item_id = fi.id
       JOIN districts fds ON fr.district_id = fds.id
       JOIN categories c ON li.category_id = c.id
       WHERE ${conds.join(' AND ')}
       ORDER BY m.match_score DESC, m.updated_at DESC`,
      params
    );

    const matches = rows.map((r) => ({
      ...r,
      matchedAttributes: JSON.parse(r.matched_attributes_json || '[]'),
      missingAttributes: JSON.parse(r.missing_attributes_json || '[]'),
      conflictingAttributes: JSON.parse(r.conflicting_attributes_json || '[]')
    }));

    const bandCounts = {
      strong: matches.filter((m) => m.match_classification === 'strong_match').length,
      possible: matches.filter((m) => m.match_classification === 'possible_match').length,
      low: matches.filter((m) => m.match_classification === 'low_confidence').length
    };

    return res.render('matches/index', {
      title: 'AI Match Suggestions — LostFinder Bangladesh',
      matches,
      bandCounts,
      filterBand
    });
  } catch (err) {
    return next(err);
  }
}

async function getMatchDetail(req, res, next) {
  try {
    const id = Number(req.params.id);
    const match = await db.queryOne(
      `SELECT m.*,
              lr.user_id AS lost_user_id, lr.case_id AS lost_case_id, lr.lost_date, lr.lost_time, lr.approximate_location AS lost_location, lr.report_status AS lost_status,
              li.item_name AS lost_item_name, li.brand AS lost_brand, li.model AS lost_model, li.color AS lost_color, li.description AS lost_description, li.unique_characteristics AS lost_unique,
              ldv.name AS lost_division, lds.name AS lost_district,
              fr.user_id AS found_user_id, fr.case_id AS found_case_id, fr.found_date, fr.found_time, fr.approximate_location AS found_location, fr.report_status AS found_status,
              fi.item_name AS found_item_name, fi.brand AS found_brand, fi.model AS found_model, fi.color AS found_color, fi.description AS found_description,
              fdv.name AS found_division, fds.name AS found_district,
              c.name AS category_name
       FROM matches m
       JOIN lost_reports lr ON m.lost_report_id = lr.id
       JOIN items li ON lr.item_id = li.id
       JOIN divisions ldv ON lr.division_id = ldv.id
       JOIN districts lds ON lr.district_id = lds.id
       JOIN found_reports fr ON m.found_report_id = fr.id
       JOIN items fi ON fr.item_id = fi.id
       JOIN divisions fdv ON fr.division_id = fdv.id
       JOIN districts fds ON fr.district_id = fds.id
       JOIN categories c ON li.category_id = c.id
       WHERE m.id = ?`,
      [id]
    );

    if (!match) {
      return res.status(404).render('pages/error', { title: 'Match Not Found', statusCode: 404, message: 'Match record not found.' });
    }

    const isLostOwner = Number(req.user.id) === Number(match.lost_user_id);
    const isFoundOwner = Number(req.user.id) === Number(match.found_user_id);
    const isAdmin = isAdminRole(req.user);

    if (!isLostOwner && !isFoundOwner && !isAdmin) {
      return res.status(403).render('pages/error', { title: 'Access Denied', statusCode: 403, message: 'You are not a party to this match.' });
    }

    if (match.status === 'suggested') {
      await db.execute("UPDATE matches SET status = 'viewed' WHERE id = ?", [id]);
    }

    return res.render('matches/detail', {
      title: `Match Analysis (${Math.round(match.match_score)}%) — LostFinder Bangladesh`,
      match: {
        ...match,
        attributeScores: JSON.parse(match.attribute_scores_json || '{}'),
        matchedAttributes: JSON.parse(match.matched_attributes_json || '[]'),
        missingAttributes: JSON.parse(match.missing_attributes_json || '[]'),
        conflictingAttributes: JSON.parse(match.conflicting_attributes_json || '[]')
      },
      isLostOwner,
      isFoundOwner,
      isAdmin
    });
  } catch (err) {
    return next(err);
  }
}

async function dismissMatch(req, res, next) {
  try {
    const id = Number(req.params.id);
    const match = await db.queryOne(
      `SELECT m.id, lr.user_id AS lost_user_id, fr.user_id AS found_user_id
       FROM matches m
       JOIN lost_reports lr ON m.lost_report_id = lr.id
       JOIN found_reports fr ON m.found_report_id = fr.id
       WHERE m.id = ?`,
      [id]
    );
    if (!match) return res.status(404).redirect('/matches');
    if (
      Number(req.user.id) !== Number(match.lost_user_id) &&
      Number(req.user.id) !== Number(match.found_user_id) &&
      !isAdminRole(req.user)
    ) {
      return res.status(403).render('pages/error', { title: 'Forbidden', statusCode: 403, message: 'Unauthorized.' });
    }

    await db.execute("UPDATE matches SET status = 'dismissed' WHERE id = ?", [id]);
    setFlash(req, 'info', 'Match dismissed.');
    return res.redirect('/matches');
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listMyMatches,
  getMatchDetail,
  dismissMatch
};
