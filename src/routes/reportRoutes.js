'use strict';

const express = require('express');
const { body } = require('express-validator');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { reportCreateLimiter } = require('../middleware/rateLimit');
const { publicImageUpload, foundReportUpload, verifyUploadedFiles } = require('../middleware/upload');
const lostController = require('../controllers/lostController');
const foundController = require('../controllers/foundController');

const lostValidation = [
  body('item_name').trim().isLength({ min: 2, max: 180 }).withMessage('Item name is required (2–180 chars).'),
  body('category_id').isInt({ min: 1 }).withMessage('Please select a valid category.'),
  body('description').trim().isLength({ min: 10, max: 3000 }).withMessage('Detailed description must be at least 10 characters.'),
  body('division_id').isInt({ min: 1 }).withMessage('Please select a division.'),
  body('district_id').isInt({ min: 1 }).withMessage('Please select a district.'),
  body('approximate_location').trim().isLength({ min: 3, max: 255 }).withMessage('Approximate location is required.'),
  body('lost_date').isISO8601().withMessage('Please provide a valid lost date.')
];

const foundValidation = [
  body('item_name').trim().isLength({ min: 2, max: 180 }).withMessage('Item name is required (2–180 chars).'),
  body('category_id').isInt({ min: 1 }).withMessage('Please select a valid category.'),
  body('description').trim().isLength({ min: 10, max: 3000 }).withMessage('Public description must be at least 10 characters.'),
  body('division_id').isInt({ min: 1 }).withMessage('Please select a division.'),
  body('district_id').isInt({ min: 1 }).withMessage('Please select a district.'),
  body('approximate_location').trim().isLength({ min: 3, max: 255 }).withMessage('Approximate found location is required.'),
  body('found_date').isISO8601().withMessage('Please provide a valid found date.')
];

// ============================================================================
// LOST REPORT ROUTES (Static routes registered strictly BEFORE numeric :id)
// Supports both canonical /items/lost/* and legacy /lost/* paths cleanly.
// ============================================================================
router.get(['/lost', '/items/lost'], lostController.listLostReports);
router.get(['/lost/new', '/items/lost/new'], requireAuth, lostController.getNewLostForm);
router.post(
  ['/lost', '/items/lost'],
  requireAuth,
  reportCreateLimiter,
  publicImageUpload.array('images', 5),
  verifyCsrf,
  verifyUploadedFiles,
  lostValidation,
  lostController.createLostReport
);
router.get(['/lost/:id(\\d+)', '/items/lost/:id(\\d+)'], lostController.getLostReportDetail);
router.get(['/lost/:id(\\d+)/edit', '/items/lost/:id(\\d+)/edit'], requireAuth, lostController.getEditLostForm);
router.post(['/lost/:id(\\d+)/edit', '/items/lost/:id(\\d+)/edit'], requireAuth, lostValidation, lostController.updateLostReport);
router.post(['/lost/:id(\\d+)/status', '/items/lost/:id(\\d+)/status'], requireAuth, lostController.updateLostStatus);

// ============================================================================
// FOUND REPORT ROUTES (Static routes registered strictly BEFORE numeric :id)
// Supports both canonical /items/found/* and legacy /found/* paths cleanly.
// ============================================================================
router.get(['/found', '/items/found'], foundController.listFoundReports);
router.get(['/found/new', '/items/found/new'], requireAuth, foundController.getNewFoundForm);
router.post(
  ['/found', '/items/found'],
  requireAuth,
  reportCreateLimiter,
  foundReportUpload.fields([
    { name: 'public_images', maxCount: 5 },
    { name: 'private_images', maxCount: 5 }
  ]),
  verifyCsrf,
  verifyUploadedFiles,
  foundValidation,
  foundController.createFoundReport
);
router.get(['/found/:id(\\d+)', '/items/found/:id(\\d+)'], foundController.getFoundReportDetail);
router.get(['/found/:id(\\d+)/edit', '/items/found/:id(\\d+)/edit'], requireAuth, foundController.getEditFoundForm);
router.post(['/found/:id(\\d+)/edit', '/items/found/:id(\\d+)/edit'], requireAuth, foundValidation, foundController.updateFoundReport);
router.post(['/found/:id(\\d+)/status', '/items/found/:id(\\d+)/status'], requireAuth, foundController.updateFoundStatus);

module.exports = router;
