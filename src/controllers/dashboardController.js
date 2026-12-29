'use strict';

const db = require('../config/database');
const privacyService = require('../services/privacyService');
const notificationService = require('../services/notificationService');
const savedItemService = require('../services/savedItemService');
const aiRecommendationService = require('../services/aiRecommendationService');
const contributionService = require('../services/contributionService');

async function getUserDashboard(req, res, next) {
  try {
    const userId = req.user.id;

    const [myLost] = await db.query(
      `SELECT lr.*, i.item_name, i.brand, i.color, c.name AS category_name, ds.name AS district_name,
              (SELECT COUNT(*) FROM claims cl WHERE cl.lost_report_id = lr.id AND cl.found_report_id IS NULL) AS claim_count
       FROM lost_reports lr
       JOIN items i ON lr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON lr.district_id = ds.id
       WHERE lr.user_id = ? AND lr.deleted_at IS NULL
       ORDER BY lr.created_at DESC`,
      [userId]
    );

    const [myFound] = await db.query(
      `SELECT fr.*, i.item_name, i.brand, i.color, c.name AS category_name, ds.name AS district_name,
              (SELECT COUNT(*) FROM claims cl WHERE cl.found_report_id = fr.id) AS claim_count
       FROM found_reports fr
       JOIN items i ON fr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON fr.district_id = ds.id
       WHERE fr.user_id = ? AND fr.deleted_at IS NULL
       ORDER BY fr.created_at DESC`,
      [userId]
    );

    const [myMatches] = await db.query(
      `SELECT m.*,
              lr.case_id AS lost_case_id, lr.user_id AS lost_user_id, li.item_name AS lost_item_name,
              fr.case_id AS found_case_id, fr.user_id AS found_user_id, fi.item_name AS found_item_name
       FROM matches m
       JOIN lost_reports lr ON m.lost_report_id = lr.id
       JOIN items li ON lr.item_id = li.id
       JOIN found_reports fr ON m.found_report_id = fr.id
       JOIN items fi ON fr.item_id = fi.id
       WHERE (lr.user_id = ? OR fr.user_id = ?)
         AND lr.deleted_at IS NULL AND fr.deleted_at IS NULL
       ORDER BY m.match_score DESC, m.created_at DESC LIMIT 10`,
      [userId, userId]
    );

    // Direct Claim Requests received on the user's Lost Reports (with claimant summary & first supporting evidence)
    const [rawLostClaims] = await db.query(
      `SELECT cl.*,
              lr.case_id AS lost_case_id, lr.id AS target_lost_id,
              li.item_name,
              u.full_name AS claimant_name,
              u.is_email_verified AS claimant_email_verified,
              u.is_phone_verified AS claimant_phone_verified,
              COALESCE(up.recovery_count, 0) AS claimant_recovery_count,
              (SELECT oe.id FROM ownership_evidence oe WHERE oe.claim_id = cl.id ORDER BY oe.id ASC LIMIT 1) AS first_evidence_id,
              (SELECT oe.original_name FROM ownership_evidence oe WHERE oe.claim_id = cl.id ORDER BY oe.id ASC LIMIT 1) AS first_evidence_name,
              (SELECT oe.mime_type FROM ownership_evidence oe WHERE oe.claim_id = cl.id ORDER BY oe.id ASC LIMIT 1) AS first_evidence_mime
       FROM claims cl
       JOIN lost_reports lr ON cl.lost_report_id = lr.id
       JOIN items li ON lr.item_id = li.id
       JOIN users u ON cl.claimant_id = u.id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE lr.user_id = ? AND cl.found_report_id IS NULL AND lr.deleted_at IS NULL
       ORDER BY CASE WHEN cl.claim_status IN ('pending','under_review','more_info_required') THEN 0 ELSE 1 END,
                cl.created_at DESC
       LIMIT 20`,
      [userId]
    );

    const lostClaimRequests = rawLostClaims.map((c) => ({
      ...c,
      private_identifying_feature: privacyService.decryptText(c.private_identifying_feature_encrypted)
    }));

    const [myClaims] = await db.query(
      `SELECT cl.*,
              COALESCE(fr.case_id, lr.case_id) AS target_case_id,
              fr.case_id AS found_case_id,
              fr.user_id AS finder_id,
              lr.user_id AS lost_owner_id,
              COALESCE(fi.item_name, li.item_name) AS item_name,
              u.full_name AS claimant_name
       FROM claims cl
       LEFT JOIN found_reports fr ON cl.found_report_id = fr.id
       LEFT JOIN items fi ON fr.item_id = fi.id
       LEFT JOIN lost_reports lr ON cl.lost_report_id = lr.id
       LEFT JOIN items li ON lr.item_id = li.id
       JOIN users u ON cl.claimant_id = u.id
       WHERE cl.claimant_id = ? OR fr.user_id = ? OR (cl.found_report_id IS NULL AND lr.user_id = ?)
       ORDER BY cl.created_at DESC LIMIT 12`,
      [userId, userId, userId]
    );

    const [recoveries] = await db.query(
      `SELECT rr.*, c.name AS category_name, d.name AS district_name,
              fr.case_id AS found_case_id, lr.case_id AS lost_case_id
       FROM recovery_records rr
       JOIN categories c ON rr.category_id = c.id
       JOIN districts d ON rr.district_id = d.id
       LEFT JOIN found_reports fr ON rr.found_report_id = fr.id
       LEFT JOIN lost_reports lr ON rr.lost_report_id = lr.id
       WHERE rr.owner_id = ? OR rr.finder_id = ?
       ORDER BY rr.recovered_at DESC`,
      [userId, userId]
    );

    const notifications = await notificationService.listForUser(userId, 8);
    const savedItems = await savedItemService.listSavedItems(userId, 8);
    const recommendations = await aiRecommendationService.getRecommendationsForUser(userId, 4);
    const contribution = await contributionService.getUserContributionSummary(userId);

    const stats = {
      totalLost: myLost.length,
      totalFound: myFound.length,
      potentialMatches: myMatches.length,
      activeClaims: myClaims.filter((c) => ['pending', 'under_review', 'more_info_required', 'accepted', 'approved', 'disputed'].includes(c.claim_status)).length,
      recoveredItems: recoveries.length,
      savedCount: savedItems.length,
      contributionPoints: contribution.totalPoints
    };

    return res.render('dashboard/index', {
      title: 'My Dashboard — LostFinder Bangladesh',
      stats,
      myLost,
      myFound,
      myMatches,
      lostClaimRequests,
      myClaims,
      recoveries,
      notifications,
      savedItems,
      recommendations,
      contribution
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getUserDashboard };
