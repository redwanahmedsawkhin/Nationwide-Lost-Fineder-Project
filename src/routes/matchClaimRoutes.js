'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { claimCreateLimiter, claimActionLimiter } = require('../middleware/rateLimit');
const { privateImageUpload, privateEvidenceUpload, verifyUploadedFiles } = require('../middleware/upload');
const matchController = require('../controllers/matchController');
const claimController = require('../controllers/claimController');
const chatController = require('../controllers/chatController');

// Matches
router.get('/matches', requireAuth, matchController.listMyMatches);
router.get('/matches/:id', requireAuth, matchController.getMatchDetail);
router.post('/matches/:id/dismiss', requireAuth, matchController.dismissMatch);

// Direct Claims on Lost Reports (no separate Found Report required)
router.get('/items/lost/:lostId/claim/found', requireAuth, claimController.getDirectFoundClaimForm);
router.post(
  '/items/lost/:lostId/claim/found',
  requireAuth,
  claimCreateLimiter,
  privateImageUpload.single('item_photo'),
  verifyCsrf,
  verifyUploadedFiles,
  claimController.createDirectFoundClaim
);

router.get('/items/lost/:lostId/claim/owner', requireAuth, claimController.getDirectOwnerClaimForm);
router.post(
  '/items/lost/:lostId/claim/owner',
  requireAuth,
  claimCreateLimiter,
  privateEvidenceUpload.single('proof_photo'),
  verifyCsrf,
  verifyUploadedFiles,
  claimController.createDirectOwnerClaim
);

// Ownership Claims & Verification (Found Report + Direct Lost Report Claims)
router.get('/claims', requireAuth, claimController.listMyClaims);
router.get('/claims/new/:foundId', requireAuth, claimController.getNewClaimForm);
router.post(
  '/claims/new/:foundId',
  requireAuth,
  claimCreateLimiter,
  privateEvidenceUpload.array('evidence_files', 5),
  verifyCsrf,
  verifyUploadedFiles,
  claimController.createClaim
);
router.get('/claims/:id', requireAuth, claimController.getClaimDetail);
router.post('/claims/:id/review', requireAuth, claimActionLimiter, claimController.reviewClaimDecision);
router.post('/claims/:id/action', requireAuth, claimActionLimiter, claimController.handleDirectClaimAction);
router.post(
  '/claims/:id/respond',
  requireAuth,
  claimActionLimiter,
  privateEvidenceUpload.single('additional_evidence'),
  verifyCsrf,
  verifyUploadedFiles,
  claimController.respondMoreInfo
);
router.post('/claims/:id/cancel', requireAuth, claimActionLimiter, claimController.cancelClaim);

// Safe Handover & Dual-Party Confirmation
router.post('/handover/claim/:claimId', requireAuth, claimActionLimiter, chatController.postCreateHandover);
router.post('/handover/:handoverId/confirm', requireAuth, claimActionLimiter, chatController.postConfirmHandover);

// Access-Controlled Private File Streaming
router.get('/files/private/:kind/:id', requireAuth, claimController.servePrivateFile);

module.exports = router;
