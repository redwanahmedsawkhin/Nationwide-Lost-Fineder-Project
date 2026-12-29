'use strict';

const notificationService = require('../services/notificationService');
const { sanitizeRedirectUrl } = require('../utils/safeRedirect');

async function listNotifications(req, res, next) {
  try {
    const notifications = await notificationService.listForUser(req.user.id, 60);
    return res.render('dashboard/notifications', {
      title: 'Notifications — LostFinder Bangladesh',
      notifications
    });
  } catch (err) {
    return next(err);
  }
}

async function markRead(req, res, next) {
  try {
    await notificationService.markAsRead(Number(req.params.id), req.user.id);
    if (req.get('X-Requested-With') === 'fetch') {
      return res.json({ ok: true });
    }
    return res.redirect(sanitizeRedirectUrl(req.body.return_to, '/notifications'));
  } catch (err) {
    return next(err);
  }
}

async function markAllRead(req, res, next) {
  try {
    await notificationService.markAllAsRead(req.user.id);
    if (req.get('X-Requested-With') === 'fetch') {
      return res.json({ ok: true });
    }
    return res.redirect('/notifications');
  } catch (err) {
    return next(err);
  }
}

async function apiUnreadCount(req, res, next) {
  try {
    const count = await notificationService.getUnreadCount(req.user.id);
    return res.json({ unreadCount: count });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listNotifications,
  markRead,
  markAllRead,
  apiUnreadCount
};
