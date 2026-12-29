'use strict';

const db = require('../config/database');

/**
 * Transparent, event-driven Contribution & Reputation System.
 *
 * Scoring formula (documented publicly to users):
 * - Completed dual-party physical handover: +50 pts (per unique handover)
 * - Completed verified item recovery:      +30 pts (per unique recovery)
 * - Verified helpful found report:         +15 pts (only when linked to a confirmed recovery)
 *
 * Safeguards:
 * - Unique `event_key` strictly prevents duplicate score awards.
 * - NEVER awards points for raw report volume or mere claim acceptance.
 * - Badges reflect real completed system events only.
 */
const POINTS_BY_EVENT = {
  handover_completed: 50,
  recovery_completed: 30,
  verified_helpful_report: 15
};

const SCORING_RULES = [
  { eventType: 'handover_completed', points: 50, label: 'Completing a verified dual-party physical handover' },
  { eventType: 'recovery_completed', points: 30, label: 'Successfully helping reunite a lost item with its owner' },
  { eventType: 'verified_helpful_report', points: 15, label: 'Submitting a valid report that led to a confirmed recovery' }
];

async function awardContributionEvent({ userId, eventKey, eventType, points = null, entityType = null, entityId = null, description, createdBy = null }) {
  if (!userId || !eventKey || !eventType) return { awarded: false, reason: 'invalid_args' };
  const resolvedPoints = points !== null && points !== undefined ? Number(points) : Number(POINTS_BY_EVENT[eventType] || 0);
  if (!Number.isFinite(resolvedPoints) || resolvedPoints === 0) {
    return { awarded: false, reason: 'zero_points' };
  }

  const existing = await db.queryOne('SELECT id FROM contribution_events WHERE event_key = ?', [eventKey]);
  if (existing) {
    return { awarded: false, duplicate: true, eventId: existing.id };
  }

  const res = await db.execute(
    `INSERT INTO contribution_events (user_id, event_key, event_type, points, entity_type, entity_id, description, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, eventKey, eventType, resolvedPoints, entityType, entityId, description || eventType, createdBy]
  );

  await recomputeUserScoreAndBadges(userId);
  return { awarded: true, duplicate: false, eventId: res.insertId, points: resolvedPoints };
}

async function recomputeUserScoreAndBadges(userId) {
  const sumRow = await db.queryOne('SELECT COALESCE(SUM(points), 0) AS total FROM contribution_events WHERE user_id = ?', [userId]);
  const totalPoints = Math.max(0, Number(sumRow?.total || 0));

  const recoveryRow = await db.queryOne(
    'SELECT COUNT(*) AS c FROM recovery_records WHERE owner_id = ? OR finder_id = ?',
    [userId, userId]
  );
  const completedRecoveries = Number(recoveryRow?.c || 0);

  const handoverRow = await db.queryOne(
    "SELECT COUNT(*) AS c FROM contribution_events WHERE user_id = ? AND event_type = 'handover_completed'",
    [userId]
  );
  const completedHandovers = Number(handoverRow?.c || 0);

  // Keep user_profiles.trust_score synced cleanly (base 50 + bounded contribution bonus)
  const trustScore = Math.min(100, 50 + Math.round(totalPoints / 5));
  await db.execute(
    'UPDATE user_profiles SET trust_score = ? WHERE user_id = ?',
    [trustScore, userId]
  );

  // Award real event-backed badges (idempotent via UNIQUE (user_id, badge_code))
  const badgesToGrant = [];
  if (completedHandovers >= 1) {
    badgesToGrant.push({
      code: 'helpful_contributor',
      label: 'Helpful Contributor',
      reason: 'Completed at least one dual-party verified handover.'
    });
  }
  if (completedRecoveries >= 1) {
    badgesToGrant.push({
      code: 'successful_recovery',
      label: 'Successful Recovery',
      reason: 'Participated in a confirmed item recovery.'
    });
  }
  if (totalPoints >= 100 || completedRecoveries >= 3) {
    badgesToGrant.push({
      code: 'community_supporter',
      label: 'Community Supporter',
      reason: 'Earned 100+ contribution points or 3+ verified recoveries.'
    });
  }

  for (const b of badgesToGrant) {
    await db.execute(
      `INSERT IGNORE INTO user_badges (user_id, badge_code, badge_label, reason)
       VALUES (?, ?, ?, ?)`,
      [userId, b.code, b.label, b.reason]
    );
  }

  return { totalPoints, trustScore, completedRecoveries, completedHandovers };
}

async function getUserContributionSummary(userId) {
  const [events] = await db.query(
    'SELECT * FROM contribution_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
    [userId]
  );
  const [badges] = await db.query(
    'SELECT * FROM user_badges WHERE user_id = ? ORDER BY awarded_at DESC',
    [userId]
  );
  const sumRow = await db.queryOne('SELECT COALESCE(SUM(points), 0) AS total FROM contribution_events WHERE user_id = ?', [userId]);
  const totalPoints = Math.max(0, Number(sumRow?.total || 0));

  return {
    totalPoints,
    badges,
    events,
    rules: SCORING_RULES
  };
}

async function recordAdminScoreAdjustment({ userId, deltaPoints, reason, adminId }) {
  const delta = parseInt(deltaPoints, 10);
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 500) {
    throw new Error('Adjustment points must be a non-zero integer between -500 and +500.');
  }
  const eventKey = `admin_adj:${userId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  return awardContributionEvent({
    userId,
    eventKey,
    eventType: 'admin_adjustment',
    points: delta,
    entityType: 'user',
    entityId: userId,
    description: `Admin score review: ${String(reason || 'Manual review adjustment').slice(0, 200)}`,
    createdBy: adminId
  });
}

module.exports = {
  POINTS_BY_EVENT,
  SCORING_RULES,
  awardContributionEvent,
  recomputeUserScoreAndBadges,
  getUserContributionSummary,
  recordAdminScoreAdjustment
};
