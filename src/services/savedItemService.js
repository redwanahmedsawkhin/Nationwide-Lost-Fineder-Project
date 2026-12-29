'use strict';

const db = require('../config/database');
const notificationService = require('./notificationService');

async function isSavedByUser(userId, reportType, reportId) {
  if (!userId || !reportId) return false;
  try {
    const row = await db.queryOne(
      'SELECT id FROM saved_items WHERE user_id = ? AND report_type = ? AND report_id = ?',
      [userId, reportType, reportId]
    );
    return Boolean(row);
  } catch (_) {
    return false;
  }
}

async function toggleSavedItem(userId, reportType, reportId) {
  if (!['lost', 'found'].includes(reportType)) {
    throw new Error('Invalid report type.');
  }
  const table = reportType === 'lost' ? 'lost_reports' : 'found_reports';
  const target = await db.queryOne(`SELECT id, case_id FROM ${table} WHERE id = ? AND deleted_at IS NULL`, [reportId]);
  if (!target) {
    throw new Error('Report not found.');
  }

  const existing = await db.queryOne(
    'SELECT id FROM saved_items WHERE user_id = ? AND report_type = ? AND report_id = ?',
    [userId, reportType, reportId]
  );
  if (existing) {
    await db.execute('DELETE FROM saved_items WHERE id = ? AND user_id = ?', [existing.id, userId]);
    return { saved: false, caseId: target.case_id };
  }

  await db.execute(
    'INSERT IGNORE INTO saved_items (user_id, report_type, report_id, notify_on_match) VALUES (?, ?, ?, 1)',
    [userId, reportType, reportId]
  );
  return { saved: true, caseId: target.case_id };
}

async function listSavedItems(userId, limit = 30) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
  try {
    const [lostSaved] = await db.query(
      `SELECT si.id AS saved_id, 'lost' AS report_type, si.report_id, si.created_at AS saved_at,
              lr.case_id, lr.report_status, lr.approximate_location, lr.lost_date AS event_date,
              i.item_name, i.brand, i.color, c.name AS category_name, ds.name AS district_name,
              (SELECT filename FROM item_images ii WHERE ii.report_type = 'lost' AND ii.report_id = lr.id AND ii.storage_zone = 'public' ORDER BY ii.id ASC LIMIT 1) AS cover_image
       FROM saved_items si
       JOIN lost_reports lr ON si.report_id = lr.id
       JOIN items i ON lr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON lr.district_id = ds.id
       WHERE si.user_id = ? AND si.report_type = 'lost' AND lr.deleted_at IS NULL`,
      [userId]
    );
    const [foundSaved] = await db.query(
      `SELECT si.id AS saved_id, 'found' AS report_type, si.report_id, si.created_at AS saved_at,
              fr.case_id, fr.report_status, fr.approximate_location, fr.found_date AS event_date,
              i.item_name, i.brand, i.color, c.name AS category_name, ds.name AS district_name,
              (SELECT filename FROM item_images ii WHERE ii.report_type = 'found' AND ii.report_id = fr.id AND ii.storage_zone = 'public' ORDER BY ii.id ASC LIMIT 1) AS cover_image
       FROM saved_items si
       JOIN found_reports fr ON si.report_id = fr.id
       JOIN items i ON fr.item_id = i.id
       JOIN categories c ON i.category_id = c.id
       JOIN districts ds ON fr.district_id = ds.id
       WHERE si.user_id = ? AND si.report_type = 'found' AND fr.deleted_at IS NULL`,
      [userId]
    );
    return [...lostSaved, ...foundSaved]
      .sort((a, b) => new Date(b.saved_at) - new Date(a.saved_at))
      .slice(0, safeLimit);
  } catch (_) {
    return [];
  }
}

/**
 * Notifies users who saved either side of a newly matched Lost/Found pair (excluding report owners who already got owner notifications).
 */
async function notifyWatchlistOnMatch({ lostReportId, foundReportId, lostOwnerId, foundOwnerId, lostCaseId, foundCaseId, matchScore }) {
  try {
    const [watchers] = await db.query(
      `SELECT DISTINCT user_id, report_type, report_id
       FROM saved_items
       WHERE notify_on_match = 1
         AND ((report_type = 'lost' AND report_id = ?) OR (report_type = 'found' AND report_id = ?))`,
      [lostReportId, foundReportId]
    );

    for (const w of watchers) {
      const uid = Number(w.user_id);
      if (uid === Number(lostOwnerId) || uid === Number(foundOwnerId)) continue;
      const targetUrl = w.report_type === 'lost' ? `/found/${foundReportId}` : `/lost/${lostReportId}`;
      const watchedCase = w.report_type === 'lost' ? lostCaseId : foundCaseId;
      const newCase = w.report_type === 'lost' ? foundCaseId : lostCaseId;
      await notificationService.createNotification({
        userId: uid,
        type: 'possible_match',
        title: `Watchlist Match Alert (${Math.round(matchScore)}%)`,
        message: `A new matching report (${newCase}) was detected for your saved item (${watchedCase}).`,
        linkUrl: targetUrl
      });
    }
  } catch (_) {
    // Non-fatal
  }
}

module.exports = {
  isSavedByUser,
  toggleSavedItem,
  listSavedItems,
  notifyWatchlistOnMatch
};
