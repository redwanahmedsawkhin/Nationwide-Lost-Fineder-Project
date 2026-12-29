'use strict';

const express = require('express');
const { body } = require('express-validator');
const router = express.Router();
const { requireGuest, requireAuth } = require('../middleware/auth');
const { authLimiter, registerLimiter, verifyLimiter, resendVerifyLimiter, resetPasswordLimiter } = require('../middleware/rateLimit');
const authController = require('../controllers/authController');

const registerValidation = [
  body('full_name').trim().isLength({ min: 2, max: 120 }).withMessage('Full name must be between 2 and 120 characters.'),
  // Preserve exact user email characters (do not strip dots from Gmail addresses)
  body('email').trim().isEmail().withMessage('Please provide a valid email address.').toLowerCase(),
  body('phone')
    .optional({ values: 'falsy' })
    .trim()
    .matches(/^[+\d][\d\s-]{7,20}$/)
    .withMessage('Please enter a valid phone number (e.g. +8801XXXXXXXXX or 01XXXXXXXXX).'),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters long.'),
  body('confirm_password').custom((val, { req }) => {
    if (val !== req.body.password) throw new Error('Password confirmation does not match.');
    return true;
  })
];

const loginValidation = [
  body('email').trim().isEmail().withMessage('Please enter a valid email address.').toLowerCase(),
  body('password').notEmpty().withMessage('Password is required.')
];

const resendVerificationValidation = [
  body('email').trim().isEmail().withMessage('Please enter a valid email address.').toLowerCase()
];

router.get('/login', requireGuest, authController.getLoginPage);
router.post('/login', requireGuest, authLimiter, loginValidation, authController.postLogin);

router.get('/register', requireGuest, authController.getRegisterPage);
router.post('/register', requireGuest, registerLimiter, registerValidation, authController.postRegister);

router.get('/check-inbox', requireGuest, authController.getCheckInboxPage);
router.get('/verify-email', verifyLimiter, authController.getVerifyEmail);
router.get('/resend-verification', requireGuest, authController.getResendVerificationPage);
router.post('/resend-verification', requireGuest, resendVerifyLimiter, resendVerificationValidation, authController.postResendVerification);

router.post('/logout', requireAuth, authController.postLogout);

router.get('/forgot-password', requireGuest, authController.getForgotPasswordPage);
router.post('/forgot-password', requireGuest, authLimiter, authController.postForgotPassword);
router.post('/reset-password', requireGuest, resetPasswordLimiter, authController.postResetPassword);

module.exports = router;
