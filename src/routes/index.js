'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { otpVerifyLimiter } = require('../middleware/rateLimit');
const homeController = require('../controllers/homeController');
const apiController = require('../controllers/apiController');
const dashboardController = require('../controllers/dashboardController');
const authController = require('../controllers/authController');
const notificationController = require('../controllers/notificationController');
const demoController = require('../controllers/demoController');
const featureController = require('../controllers/featureController');

router.get('/', homeController.getHomepage);
router.get('/demo', requireAdmin, demoController.getDemoCenter);
router.get('/how-it-works', homeController.getHowItWorks);
router.get('/safety-center', homeController.getSafetyCenter);
router.get('/about', homeController.getAbout);
router.get('/search', apiController.getSearchPage);
router.get('/offline', featureController.getOfflinePage);

// Bilingual Language Switcher (English / Bengali)
router.post('/preferences/language', featureController.postSwitchLanguage);

// Public QR Code, Printable Poster & Report Summary PDF
router.get('/reports/:type/:id/qr.svg', featureController.getReportQrSvg);
router.get('/reports/:type/:id/poster', featureController.getReportQrPoster);
router.get('/reports/:type/:id/export.pdf', featureController.getReportSummaryPdf);
router.post('/reports/:type/:id/reactivate', requireAuth, featureController.postReactivateReport);

// Saved Items / Watchlist
router.get('/saved', requireAuth, featureController.getSavedItemsPage);
router.post('/saved/:type/:id/toggle', requireAuth, featureController.postToggleSavedItem);

// Authorized Claim Receipt & Completed Recovery Certificate
router.get('/claims/:id/receipt', requireAuth, featureController.getClaimReceipt);
router.get('/claims/:id/receipt.pdf', requireAuth, featureController.getClaimReceipt);
router.get('/recoveries/:id/certificate', requireAuth, featureController.getRecoveryCertificate);
router.get('/recoveries/:id/certificate.pdf', requireAuth, featureController.getRecoveryCertificate);

router.get('/dashboard', requireAuth, dashboardController.getUserDashboard);
router.get('/profile', requireAuth, authController.getProfilePage);
router.post('/profile', requireAuth, authController.postUpdateProfile);
router.post('/profile/notifications', requireAuth, featureController.postUpdateNotificationPreferences);
router.get('/profile/contributions.pdf', requireAuth, featureController.getUserContributionPdf);
router.post('/profile/verify/request', requireAuth, otpVerifyLimiter, authController.postRequestVerificationOtp);
router.post('/profile/verify/confirm', requireAuth, otpVerifyLimiter, authController.postConfirmVerificationOtp);

router.get('/notifications', requireAuth, notificationController.listNotifications);
router.post('/notifications/:id/read', requireAuth, notificationController.markRead);
router.post('/notifications/read-all', requireAuth, notificationController.markAllRead);

module.exports = router;
