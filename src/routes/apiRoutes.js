'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { publicImageUpload, verifyUploadedFiles } = require('../middleware/upload');
const { apiLimiter, aiLimiter } = require('../middleware/rateLimit');
const apiController = require('../controllers/apiController');
const notificationController = require('../controllers/notificationController');

router.use(apiLimiter);

// Public Bangladesh Geography & Taxonomy APIs
router.get('/locations/divisions', apiController.getDivisions);
router.get('/locations/districts', apiController.getDistricts);
router.get('/locations/upazilas', apiController.getUpazilas);
router.get('/locations/local-areas', apiController.getLocalAreas);
router.get('/categories', apiController.getCategories);

// Public Safe Search & Suggestions APIs
router.get('/search', apiController.apiSearch);
router.get('/search/suggestions', apiController.apiSearchSuggestions);

// AI Assistant, Category Prediction, Opt-In OCR Preview & Privacy Scanner APIs (authenticated + rate-limited)
router.post('/ai/parse-report', requireAuth, aiLimiter, apiController.apiAiParseReport);
router.post('/ai/predict-category', requireAuth, aiLimiter, apiController.apiPredictCategory);
router.post(
  '/ai/ocr-preview',
  requireAuth,
  aiLimiter,
  publicImageUpload.single('image'),
  verifyCsrf,
  verifyUploadedFiles,
  apiController.apiOcrPreview
);
router.post('/ai/check-privacy', requireAuth, aiLimiter, apiController.apiPrivacyCheck);

// Authenticated Notifications Unread Count
router.get('/notifications/unread-count', requireAuth, notificationController.apiUnreadCount);

module.exports = router;
