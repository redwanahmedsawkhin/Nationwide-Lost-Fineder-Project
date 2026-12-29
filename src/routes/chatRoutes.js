'use strict';

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const chatController = require('../controllers/chatController');

router.get('/chat', requireAuth, chatController.listConversations);
router.post('/chat/claim/:claimId', requireAuth, chatController.startConversationForClaim);
router.get('/chat/:id', requireAuth, chatController.getConversationDetail);
router.post('/chat/:id/messages', requireAuth, chatController.postSendMessage);

router.post('/safety/block', requireAuth, chatController.postBlockUser);
router.post('/safety/unblock', requireAuth, chatController.postUnblockUser);
router.post('/safety/report', requireAuth, chatController.postReportContent);

module.exports = router;
