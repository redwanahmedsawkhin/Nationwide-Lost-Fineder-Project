'use strict';

const db = require('../config/database');
const mailService = require('./mailService');

let ioInstance = null;

function bindSocketIo(io) {
  ioInstance = io;
}

const DEFAULT_PREFERENCES = {
  potential_matches: 1,
  strong_matches: 1,
  claim_updates: 1,
  messages: 1,
  recovery_updates: 1,
  system_announcements: 1
};

// Essential security/moderation notifications are NEVER suppressed by user preferences
const ESSENTIAL_NOTIFICATION_TYPES = new Set([
  'report_rejected'
]);

function mapNotificationTypeToPrefKey(type, metadata = null) {
  const t = String(type || '').toLowerCase();
  if (metadata && metadata.essential === true) return null;
  if (ESSENTIAL_NOTIFICATION_TYPES.has(t)) return null;
  if (t === 'strong_match' || (t === 'possible_match' && metadata && metadata.classification === 'strong_match')) {
    return 'strong_matches';
  }
  if (t === 'possible_match' || t === 'watchlist_match') return 'potential_matches';
  if (t.includes('claim')) return 'claim_updates';
  if (t.includes('message') || t.includes('chat')) return 'messages';
  if (t.includes('recovery') || t.includes('handover')) return 'recovery_updates';
  if (t === 'system' || t === 'report_approved') return 'system_announcements';
  return null;
}

async function getPreferences(userId) {
  if (!userId) return { ...DEFAULT_PREFERENCES };
  try {
    const row = await db.queryOne('SELECT * FROM notification_preferences WHERE user_id = ?', [userId]);
    if (!row) return { ...DEFAULT_PREFERENCES };
    return {
      potential_matches: Number(row.potential_matches) === 1 ? 1 : 0,
      strong_matches: Number(row.strong_matches) === 1 ? 1 : 0,
      claim_updates: Number(row.claim_updates) === 1 ? 1 : 0,
      messages: Number(row.messages) === 1 ? 1 : 0,
      recovery_updates: Number(row.recovery_updates) === 1 ? 1 : 0,
      system_announcements: Number(row.system_announcements) === 1 ? 1 : 0
    };
  } catch (_) {
    return { ...DEFAULT_PREFERENCES };
  }
}

async function updatePreferences(userId, input = {}) {
  const clean = {
    potential_matches: input.potential_matches ? 1 : 0,
    strong_matches: input.strong_matches ? 1 : 0,
    claim_updates: input.claim_updates ? 1 : 0,
    messages: input.messages ? 1 : 0,
    recovery_updates: input.recovery_updates ? 1 : 0,
    system_announcements: input.system_announcements ? 1 : 0
  };
  const existing = await db.queryOne('SELECT user_id FROM notification_preferences WHERE user_id = ?', [userId]);
  if (existing) {
    await db.execute(
      `UPDATE notification_preferences
       SET potential_matches = ?, strong_matches = ?, claim_updates = ?, messages = ?, recovery_updates = ?, system_announcements = ?
       WHERE user_id = ?`,
      [clean.potential_matches, clean.strong_matches, clean.claim_updates, clean.messages, clean.recovery_updates, clean.system_announcements, userId]
    );
  } else {
    await db.execute(
      `INSERT INTO notification_preferences (user_id, potential_matches, strong_matches, claim_updates, messages, recovery_updates, system_announcements)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, clean.potential_matches, clean.strong_matches, clean.claim_updates, clean.messages, clean.recovery_updates, clean.system_announcements]
    );
  }
  return clean;
}

async function createNotification({ userId, type, title, message, linkUrl = null, metadata = null, sendEmailCopy = false }) {
  // Respect user notification preferences while always keeping essential security notifications active
  const prefKey = mapNotificationTypeToPrefKey(type, metadata);
  if (prefKey) {
    const prefs = await getPreferences(userId);
    if (Number(prefs[prefKey]) === 0) {
      return { suppressed: true, reason: `User disabled ${prefKey} notifications` };
    }
  }

  const metadataJson = metadata ? JSON.stringify(metadata) : null;
  const result = await db.execute(
    `INSERT INTO notifications (user_id, type, title, message, link_url, metadata_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, type, title, message, linkUrl, metadataJson]
  );

  const notification = await db.queryOne('SELECT * FROM notifications WHERE id = ?', [result.insertId]);

  if (ioInstance) {
    ioInstance.to(`user:${userId}`).emit('notification:new', {
      id: notification.id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      link_url: notification.link_url,
      created_at: notification.created_at
    });
  }

  if (sendEmailCopy) {
    const user = await db.queryOne('SELECT email, full_name, is_demo FROM users WHERE id = ?', [userId]);
    // Demo accounts MUST NEVER receive external emails
    if (user && user.email && !Number(user.is_demo) && !String(user.email).endsWith('.local') && !String(user.email).endsWith('.test')) {
      await mailService.sendEmail({
        to: user.email,
        subject: `[LostFinder Bangladesh] ${title}`,
        text: `Hello ${user.full_name},\n\n${message}\n\nVisit LostFinder Bangladesh to view details.`
      });
    }
  }

  return notification;
}

async function getUnreadCount(userId) {
  const row = await db.queryOne(
    'SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0',
    [userId]
  );
  return Number(row ? row.count : 0);
}

async function listForUser(userId, limit = 30) {
  const safeLimit = Math.max(1, Math.min(100, parseInt(limit, 10) || 30));
  const [rows] = await db.query(
    `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ${safeLimit}`,
    [userId]
  );
  return rows;
}

async function markAsRead(notificationId, userId) {
  return db.execute(
    `UPDATE notifications SET is_read = 1, read_at = NOW() WHERE id = ? AND user_id = ?`,
    [notificationId, userId]
  );
}

async function markAllAsRead(userId) {
  return db.execute(
    `UPDATE notifications SET is_read = 1, read_at = NOW() WHERE user_id = ? AND is_read = 0`,
    [userId]
  );
}

module.exports = {
  bindSocketIo,
  DEFAULT_PREFERENCES,
  getPreferences,
  updatePreferences,
  createNotification,
  getUnreadCount,
  listForUser,
  markAsRead,
  markAllAsRead
};
