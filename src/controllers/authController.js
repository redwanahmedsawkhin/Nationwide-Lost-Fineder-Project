'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { validationResult } = require('express-validator');
const db = require('../config/database');
const env = require('../config/environment');
const { setFlash, isStaffRole } = require('../middleware/auth');
const { sanitizeRedirectUrl } = require('../utils/safeRedirect');
const auditService = require('../services/auditService');
const mailService = require('../services/mailService');
const smsService = require('../services/smsService');
const notificationService = require('../services/notificationService');
const contributionService = require('../services/contributionService');
const savedItemService = require('../services/savedItemService');

const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_VERIFICATION_ATTEMPTS = 5;
const VERIFY_TOKEN_REGEX = /^[0-9a-f]{64}$/i;

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function toUtcDateTime(ms = Date.now()) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

function getBaseUrl(req) {
  if (env.isProd) {
    return String(env.appUrl || '').replace(/\/+$/, '');
  }
  if (req && typeof req.get === 'function' && req.get('host')) {
    return `${req.protocol}://${req.get('host')}`;
  }
  return String(env.appUrl || `http://localhost:${env.port}`).replace(/\/+$/, '');
}

async function issueEmailVerificationToken(user, req, options = {}) {
  const { incrementAttempts = false } = options;
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256(rawToken);
  const nowUtc = toUtcDateTime(Date.now());
  const expiresUtc = toUtcDateTime(Date.now() + EMAIL_VERIFY_TTL_MS);

  await db.execute(
    `UPDATE users
     SET email_verification_token_hash = ?,
         email_verification_expires_at = ?,
         email_verification_sent_at = ?,
         verification_attempts = CASE
           WHEN ? = 1 THEN COALESCE(verification_attempts, 0) + 1
           ELSE COALESCE(verification_attempts, 0)
         END
     WHERE id = ?`,
    [tokenHash, expiresUtc, nowUtc, incrementAttempts ? 1 : 0, user.id]
  );

  const verifyUrl = `${getBaseUrl(req)}/auth/verify-email?token=${rawToken}`;
  const mailConfigured = mailService.isSmtpConfigured();

  const mailResult = await mailService.sendEmail({
    to: user.email,
    subject: 'Verify Your Email Address — LostFinder Bangladesh',
    text: `Hello ${user.full_name},\n\nThank you for registering with LostFinder Bangladesh.\nPlease verify your email address by opening the single-use link below (valid for 24 hours):\n\n${verifyUrl}\n\nIf you did not create this account, you can safely ignore this email.`,
    html: `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;color:#172033;">
      <h2 style="color:#163A5F;">Verify Your Email Address</h2>
      <p>Hello ${String(user.full_name || '').replace(/[<>&"']/g, '')},</p>
      <p>Thank you for registering with <strong>LostFinder Bangladesh</strong>. Please verify your email address before logging in:</p>
      <p style="margin:24px 0;">
        <a href="${verifyUrl}" style="background:#163A5F;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">Verify Email Address</a>
      </p>
      <p style="font-size:13px;color:#64748B;">This verification link is single-use and expires in 24 hours. If you did not register an account, you may safely ignore this email.</p>
    </div>`
  });

  // Never expose verification tokens or URLs in production responses or logs
  const devVerifyUrl = !env.isProd && !mailConfigured ? verifyUrl : null;

  return {
    mailConfigured,
    mailSent: Boolean(mailResult && mailResult.sent),
    mailSimulated: Boolean(mailResult && mailResult.simulated),
    mailError: mailResult && !mailResult.sent && !mailResult.simulated ? mailResult.error : null,
    devVerifyUrl
  };
}

function parseUtcDateTime(val) {
  if (!val) return 0;
  if (val instanceof Date) return val.getTime();
  const s = String(val).trim();
  const iso = s.includes('T')
    ? (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`)
    : `${s.replace(' ', 'T')}Z`;
  return new Date(iso).getTime();
}

function getLoginPage(req, res) {
  return res.render('auth/login', {
    title: 'Login — LostFinder Bangladesh',
    nextUrl: sanitizeRedirectUrl(req.query.next, '/dashboard', { disallowAuthLoops: true }),
    errors: [],
    formData: {},
    unverifiedEmail: null
  });
}

function getRegisterPage(req, res) {
  return res.render('auth/register', {
    title: 'Create Account — LostFinder Bangladesh',
    nextUrl: sanitizeRedirectUrl(req.query.next, '/dashboard', { disallowAuthLoops: true }),
    errors: [],
    formData: {}
  });
}

async function postRegister(req, res, next) {
  try {
    const errors = validationResult(req);
    const { full_name, email, phone, password, preferred_language, next: nextUrl } = req.body;

    if (!errors.isEmpty()) {
      return res.status(400).render('auth/register', {
        title: 'Create Account — LostFinder Bangladesh',
        nextUrl: nextUrl || '/dashboard',
        errors: errors.array(),
        formData: { full_name, email, phone, preferred_language }
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await db.queryOne('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
    if (existing) {
      return res.status(409).render('auth/register', {
        title: 'Create Account — LostFinder Bangladesh',
        nextUrl: nextUrl || '/dashboard',
        errors: [{ msg: 'An account with this email address already exists.' }],
        formData: { full_name, email, phone, preferred_language }
      });
    }

    const userRole = await db.queryOne("SELECT id FROM roles WHERE name = 'user'");
    const passwordHash = await bcrypt.hash(password, 10);

    const userId = await db.transaction(async (tx) => {
      const resUser = await tx.execute(
        `INSERT INTO users (
           role_id, full_name, email, phone, password_hash,
           user_verification_status, is_email_verified, email_verified_at, account_status
         ) VALUES (?, ?, ?, ?, ?, 'unverified', 0, NULL, 'active')`,
        [userRole.id, String(full_name).trim(), normalizedEmail, phone ? String(phone).trim() : null, passwordHash]
      );
      await tx.execute(
        `INSERT INTO user_profiles (user_id, preferred_language, trust_score) VALUES (?, ?, 50)`,
        [resUser.insertId, preferred_language === 'bn' ? 'bn' : 'en']
      );
      return resUser.insertId;
    });

    const issued = await issueEmailVerificationToken(
      { id: userId, full_name: String(full_name).trim(), email: normalizedEmail },
      req,
      { incrementAttempts: true }
    );

    await auditService.logAudit({
      actorId: userId,
      action: 'user.register',
      entityType: 'user',
      entityId: userId,
      req,
      details: { emailVerified: false, mailMode: issued.mailConfigured ? 'smtp' : 'unavailable' }
    });

    // Do NOT create an authenticated session until the user verifies ownership of their email.
    req.session.pendingVerification = {
      email: normalizedEmail,
      mailConfigured: issued.mailConfigured,
      mailSent: issued.mailSent,
      mailError: issued.mailError || null,
      devVerifyUrl: issued.devVerifyUrl
    };

    return req.session.save((saveErr) => {
      if (saveErr) return next(saveErr);
      return res.redirect('/auth/check-inbox');
    });
  } catch (err) {
    return next(err);
  }
}

async function postLogin(req, res, next) {
  try {
    const errors = validationResult(req);
    const { email, password, next: nextUrl } = req.body;

    if (!errors.isEmpty()) {
      return res.status(400).render('auth/login', {
        title: 'Login — LostFinder Bangladesh',
        nextUrl: nextUrl || '/dashboard',
        errors: errors.array(),
        formData: { email },
        unverifiedEmail: null
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await db.queryOne(
      `SELECT u.*, r.name AS role_name
       FROM users u JOIN roles r ON u.role_id = r.id
       WHERE u.email = ? AND u.deleted_at IS NULL`,
      [normalizedEmail]
    );

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      await auditService.logAudit({
        actorId: user ? user.id : null,
        action: 'user.login_failed',
        entityType: 'user',
        entityId: user ? user.id : null,
        req,
        details: { email: normalizedEmail }
      });
      return res.status(401).render('auth/login', {
        title: 'Login — LostFinder Bangladesh',
        nextUrl: nextUrl || '/dashboard',
        errors: [{ msg: 'Invalid email or password.' }],
        formData: { email },
        unverifiedEmail: null
      });
    }

    const isDemoUser = Number(user.is_demo) === 1 || normalizedEmail.endsWith('@demo.lostfinder.local');
    if ((env.isProd || process.env.NODE_ENV === 'production') && isDemoUser) {
      await auditService.logAudit({
        actorId: user.id,
        action: 'user.login_blocked_demo_production',
        entityType: 'user',
        entityId: user.id,
        req,
        status: 'failure',
        details: { reason: 'Demo accounts are disabled in production' }
      });
      return res.status(403).render('auth/login', {
        title: 'Login — LostFinder Bangladesh',
        nextUrl: nextUrl || '/dashboard',
        errors: [{ msg: 'Demo accounts are disabled in production.' }],
        formData: { email: normalizedEmail },
        unverifiedEmail: null
      });
    }

    // Auto-lift temporary suspension if expiry timestamp has passed
    if (user.account_status === 'suspended' && user.suspension_expires_at) {
      const expMs = parseUtcDateTime(user.suspension_expires_at);
      if (expMs > 0 && expMs <= Date.now()) {
        await db.execute(
          `UPDATE users
           SET account_status = 'active', suspended_at = NULL, suspended_by = NULL,
               suspension_reason = NULL, suspension_expires_at = NULL
           WHERE id = ?`,
          [user.id]
        );
        user.account_status = 'active';
        user.suspension_reason = null;
        user.suspension_expires_at = null;
        await auditService.logAudit({
          actorId: null,
          action: 'system.user.suspension_expired',
          entityType: 'user',
          entityId: user.id,
          req,
          reason: 'Automatic reactivation upon suspension expiry'
        });
      }
    }

    if (user.account_status !== 'active') {
      let statusMsg = `This account is currently ${user.account_status}. Please contact support if you believe this is an error.`;
      if (user.account_status === 'suspended') {
        const reasonPart = user.suspension_reason ? ` Reason: ${user.suspension_reason}.` : '';
        const expiryPart = user.suspension_expires_at
          ? ` Scheduled reactivation: ${new Date(parseUtcDateTime(user.suspension_expires_at)).toUTCString()}.`
          : '';
        statusMsg = `Your account has been suspended by an administrator.${reasonPart}${expiryPart}`;
      }
      await auditService.logAudit({
        actorId: user.id,
        action: 'user.login_blocked_status',
        entityType: 'user',
        entityId: user.id,
        req,
        status: 'failure',
        details: { account_status: user.account_status }
      });
      return res.status(403).render('auth/login', {
        title: 'Login — LostFinder Bangladesh',
        nextUrl: nextUrl || '/dashboard',
        errors: [{ msg: statusMsg }],
        formData: { email: normalizedEmail },
        unverifiedEmail: null
      });
    }

    if (!Number(user.is_email_verified)) {
      await auditService.logAudit({
        actorId: user.id,
        action: 'user.login_blocked_unverified',
        entityType: 'user',
        entityId: user.id,
        req
      });
      return res.status(403).render('auth/login', {
        title: 'Login — LostFinder Bangladesh',
        nextUrl: nextUrl || '/dashboard',
        errors: [{ msg: 'Please verify your email address before logging in.' }],
        formData: { email: normalizedEmail },
        unverifiedEmail: normalizedEmail
      });
    }

    await db.execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);
    await auditService.logAudit({
      actorId: user.id,
      action: 'user.login',
      entityType: 'user',
      entityId: user.id,
      req
    });

    // Centralized safe relative redirect validation (prevent open redirects & auth loops)
    const defaultLanding = isStaffRole(user) ? '/admin' : '/dashboard';
    const sanitizedNext = sanitizeRedirectUrl(nextUrl, defaultLanding, { disallowAuthLoops: true });
    const safeRedirect = isStaffRole(user) && sanitizedNext === '/dashboard'
      ? defaultLanding
      : sanitizedNext;

    return req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = user.id;
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
      setFlash(req, 'success', `Welcome back, ${user.full_name}!`);
      return req.session.save((saveErr) => {
        if (saveErr) return next(saveErr);
        return res.redirect(safeRedirect);
      });
    });
  } catch (err) {
    return next(err);
  }
}

async function postLogout(req, res, next) {
  const actorId = req.user ? req.user.id : null;
  if (actorId) {
    await auditService.logAudit({ actorId, action: 'user.logout', entityType: 'user', entityId: actorId, req });
  }
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie(env.session.name);
    return res.redirect('/');
  });
}

function getForgotPasswordPage(req, res) {
  return res.render('auth/forgot-password', {
    title: 'Reset Password — LostFinder Bangladesh',
    errors: [],
    submitted: false,
    devResetHint: null,
    mailConfigured: mailService.isSmtpConfigured()
  });
}

async function postForgotPassword(req, res, next) {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const user = await db.queryOne('SELECT id, full_name, email FROM users WHERE email = ? AND deleted_at IS NULL', [email]);
    const mailConfigured = mailService.isSmtpConfigured();

    let devResetHint = null;
    if (user) {
      const otpCode = String(Math.floor(100000 + Math.random() * 900000));
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
      await db.execute(
        `INSERT INTO password_resets (user_id, purpose, token_hash, expires_at) VALUES (?, 'password_reset', ?, ?)`,
        [user.id, sha256(otpCode), expiresAt]
      );
      await mailService.sendEmail({
        to: user.email,
        subject: 'LostFinder Bangladesh — Password Reset Code',
        text: `Your password reset code is: ${otpCode} (valid for 15 minutes).`
      });
      // Development-only simulated OTP preview — NEVER exposed in production
      if (!env.isProd && env.otp.provider === 'dev') {
        devResetHint = `Local Development Simulated Reset Code (no external email was sent; hidden in production): ${otpCode}`;
      }
    }

    return res.render('auth/forgot-password', {
      title: 'Reset Password — LostFinder Bangladesh',
      errors: [],
      submitted: true,
      email,
      devResetHint,
      mailConfigured
    });
  } catch (err) {
    return next(err);
  }
}

async function postResetPassword(req, res, next) {
  try {
    const { email, otp_code, new_password } = req.body;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const mailConfigured = mailService.isSmtpConfigured();

    if (!new_password || String(new_password).length < 8) {
      return res.status(400).render('auth/forgot-password', {
        title: 'Reset Password — LostFinder Bangladesh',
        errors: [{ msg: 'New password must be at least 8 characters long.' }],
        submitted: true,
        email: normalizedEmail,
        devResetHint: null,
        mailConfigured
      });
    }

    const user = await db.queryOne('SELECT id FROM users WHERE email = ? AND deleted_at IS NULL', [normalizedEmail]);
    if (!user) {
      return res.status(400).render('auth/forgot-password', {
        title: 'Reset Password — LostFinder Bangladesh',
        errors: [{ msg: 'Invalid reset code or email.' }],
        submitted: true,
        email: normalizedEmail,
        devResetHint: null,
        mailConfigured
      });
    }

    const MAX_OTP_ATTEMPTS = 5;
    const latestToken = await db.queryOne(
      `SELECT * FROM password_resets
       WHERE user_id = ? AND purpose = 'password_reset' AND used_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [user.id]
    );

    if (!latestToken || parseUtcDateTime(latestToken.expires_at) < Date.now()) {
      return res.status(400).render('auth/forgot-password', {
        title: 'Reset Password — LostFinder Bangladesh',
        errors: [{ msg: 'Reset code is invalid or expired.' }],
        submitted: true,
        email: normalizedEmail,
        devResetHint: null,
        mailConfigured
      });
    }

    const suppliedHash = sha256(String(otp_code || '').trim());
    if (latestToken.token_hash !== suppliedHash) {
      const nextAttempts = Number(latestToken.failed_attempts || 0) + 1;
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        await db.execute('UPDATE password_resets SET failed_attempts = ?, used_at = NOW() WHERE id = ?', [nextAttempts, latestToken.id]);
        return res.status(429).render('auth/forgot-password', {
          title: 'Reset Password — LostFinder Bangladesh',
          errors: [{ msg: 'Too many invalid reset code attempts. This code has been invalidated; please request a new one.' }],
          submitted: false,
          email: normalizedEmail,
          devResetHint: null,
          mailConfigured
        });
      }
      await db.execute('UPDATE password_resets SET failed_attempts = ? WHERE id = ?', [nextAttempts, latestToken.id]);
      return res.status(400).render('auth/forgot-password', {
        title: 'Reset Password — LostFinder Bangladesh',
        errors: [{ msg: 'Reset code is invalid or expired.' }],
        submitted: true,
        email: normalizedEmail,
        devResetHint: null,
        mailConfigured
      });
    }

    const tokenRow = latestToken;

    const newHash = await bcrypt.hash(new_password, 10);
    await db.transaction(async (tx) => {
      await tx.execute('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, user.id]);
      await tx.execute('UPDATE password_resets SET used_at = NOW() WHERE id = ?', [tokenRow.id]);
    });

    await auditService.logAudit({ actorId: user.id, action: 'user.password_reset', entityType: 'user', entityId: user.id, req });
    setFlash(req, 'success', 'Your password has been reset. Please log in with your new password.');
    return res.redirect('/auth/login');
  } catch (err) {
    return next(err);
  }
}

async function getProfilePage(req, res, next) {
  try {
    const profile = await db.queryOne(
      `SELECT u.id, u.full_name, u.email, u.phone, u.user_verification_status,
              u.is_email_verified, u.is_phone_verified, u.is_identity_verified, u.created_at,
              up.bio, up.preferred_language, up.division_id, up.district_id, up.upazila_id, up.recovery_count, up.trust_score
       FROM users u LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE u.id = ?`,
      [req.user.id]
    );
    const [divisions] = await db.query('SELECT id, name, name_bn FROM divisions WHERE is_active = 1 ORDER BY name ASC');
    const [blockedUsers] = await db.query(
      `SELECT ub.id, ub.blocked_id, ub.reason, ub.created_at, u.full_name
       FROM user_blocks ub JOIN users u ON ub.blocked_id = u.id
       WHERE ub.blocker_id = ? ORDER BY ub.created_at DESC`,
      [req.user.id]
    );
    const notifPrefs = await notificationService.getPreferences(req.user.id);
    const contribution = await contributionService.getUserContributionSummary(req.user.id);
    const savedItems = await savedItemService.listSavedItems(req.user.id, 10);
    const [recentRecoveries] = await db.query(
      `SELECT rr.id, rr.recovery_code, rr.recovered_at, c.name AS category_name, ds.name AS district_name
       FROM recovery_records rr
       JOIN categories c ON rr.category_id = c.id
       JOIN districts ds ON rr.district_id = ds.id
       WHERE rr.owner_id = ? OR rr.finder_id = ?
       ORDER BY rr.recovered_at DESC LIMIT 6`,
      [req.user.id, req.user.id]
    );

    const completenessChecks = [
      Boolean(profile.full_name),
      Boolean(profile.is_email_verified),
      Boolean(profile.phone),
      Boolean(profile.division_id && profile.district_id),
      Boolean(profile.bio && String(profile.bio).trim().length >= 5),
      Boolean(profile.is_phone_verified)
    ];
    const profileCompleteness = Math.round((completenessChecks.filter(Boolean).length / completenessChecks.length) * 100);

    return res.render('dashboard/profile', {
      title: 'Profile Settings — LostFinder Bangladesh',
      profile,
      divisions,
      blockedUsers,
      notifPrefs,
      contribution,
      savedItems,
      recentRecoveries,
      profileCompleteness,
      devOtpNotice: req.session.devOtpNotice || null,
      mailConfigured: mailService.isSmtpConfigured(),
      smsConfigured: smsService.isLiveSmsConfigured()
    });
  } catch (err) {
    return next(err);
  }
}

async function postUpdateProfile(req, res, next) {
  try {
    const { full_name, phone, bio, preferred_language, division_id, district_id, upazila_id } = req.body;
    if (!full_name || String(full_name).trim().length < 2) {
      setFlash(req, 'danger', 'Full name must be at least 2 characters.');
      return res.redirect('/profile');
    }

    await db.transaction(async (tx) => {
      await tx.execute('UPDATE users SET full_name = ?, phone = ? WHERE id = ?', [
        String(full_name).trim(),
        phone ? String(phone).trim() : null,
        req.user.id
      ]);
      await tx.execute(
        `UPDATE user_profiles
         SET bio = ?, preferred_language = ?, division_id = ?, district_id = ?, upazila_id = ?
         WHERE user_id = ?`,
        [
          bio ? String(bio).trim().slice(0, 500) : null,
          preferred_language === 'bn' ? 'bn' : 'en',
          division_id ? Number(division_id) : null,
          district_id ? Number(district_id) : null,
          upazila_id ? Number(upazila_id) : null,
          req.user.id
        ]
      );
    });

    setFlash(req, 'success', 'Profile updated successfully.');
    return res.redirect('/profile');
  } catch (err) {
    return next(err);
  }
}

async function postRequestVerificationOtp(req, res, next) {
  try {
    const purpose = req.body.purpose === 'phone_otp' ? 'phone_otp' : 'email_verify';
    const otpCode = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

    await db.execute(
      `INSERT INTO password_resets (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?)`,
      [req.user.id, purpose, sha256(otpCode), expiresAt]
    );

    let deliveryResult = null;
    if (purpose === 'email_verify') {
      deliveryResult = await mailService.sendEmail({
        to: req.user.email,
        subject: 'LostFinder Bangladesh — Email Verification Code',
        text: `Your email verification code is: ${otpCode}`
      });
    } else {
      deliveryResult = await smsService.sendOtpSms({
        phone: req.user.phone,
        message: `LostFinder Bangladesh verification code: ${otpCode} (valid 15 min).`
      });
    }

    const isSimulated = Boolean(deliveryResult && deliveryResult.simulated);
    const wasSentLive = Boolean(deliveryResult && deliveryResult.sent);

    if (!env.isProd && isSimulated) {
      const channelLabel = purpose === 'phone_otp' ? 'Simulated Local Phone OTP (no external SMS sent)' : 'Simulated Local Email Verification Code (no external email sent)';
      req.session.devOtpNotice = `${channelLabel} — Dev Mode Only: ${otpCode}`;
      setFlash(req, 'info', 'Local development fallback active: a simulated 6-digit verification code was generated (no external SMS or email was sent).');
    } else if (wasSentLive) {
      delete req.session.devOtpNotice;
      setFlash(req, 'success', 'Verification code dispatched via configured provider. Enter the 6-digit code below to confirm.');
    } else {
      delete req.session.devOtpNotice;
      setFlash(req, 'warning', (deliveryResult && deliveryResult.error) || 'External email/SMS delivery is not configured in this environment. Please contact the platform administrator.');
    }

    return res.redirect('/profile');
  } catch (err) {
    return next(err);
  }
}

async function postConfirmVerificationOtp(req, res, next) {
  try {
    const purpose = req.body.purpose === 'phone_otp' ? 'phone_otp' : 'email_verify';
    const code = String(req.body.otp_code || '').trim();
    const MAX_OTP_ATTEMPTS = 5;
    const latestOtp = await db.queryOne(
      `SELECT * FROM password_resets
       WHERE user_id = ? AND purpose = ? AND used_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [req.user.id, purpose]
    );

    if (!latestOtp || parseUtcDateTime(latestOtp.expires_at) < Date.now()) {
      setFlash(req, 'danger', 'Invalid or expired verification code.');
      return res.redirect('/profile');
    }

    if (latestOtp.token_hash !== sha256(code)) {
      const nextAttempts = Number(latestOtp.failed_attempts || 0) + 1;
      if (nextAttempts >= MAX_OTP_ATTEMPTS) {
        await db.execute('UPDATE password_resets SET failed_attempts = ?, used_at = NOW() WHERE id = ?', [nextAttempts, latestOtp.id]);
        setFlash(req, 'danger', 'Too many failed verification code attempts. Please request a new code.');
      } else {
        await db.execute('UPDATE password_resets SET failed_attempts = ? WHERE id = ?', [nextAttempts, latestOtp.id]);
        setFlash(req, 'danger', 'Invalid or expired verification code.');
      }
      return res.redirect('/profile');
    }

    const row = latestOtp;

    await db.transaction(async (tx) => {
      await tx.execute('UPDATE password_resets SET used_at = NOW() WHERE id = ?', [row.id]);
      if (purpose === 'phone_otp') {
        await tx.execute(
          `UPDATE users SET is_phone_verified = 1,
           user_verification_status = CASE WHEN is_identity_verified = 1 THEN 'identity_verified' ELSE 'phone_verified' END
           WHERE id = ?`,
          [req.user.id]
        );
      } else {
        await tx.execute(
          `UPDATE users SET is_email_verified = 1,
           user_verification_status = CASE WHEN is_identity_verified = 1 THEN 'identity_verified' WHEN is_phone_verified = 1 THEN 'phone_verified' ELSE 'email_verified' END
           WHERE id = ?`,
          [req.user.id]
        );
      }
    });

    delete req.session.devOtpNotice;
    setFlash(req, 'success', purpose === 'phone_otp' ? 'Phone number verified!' : 'Email address verified!');
    return res.redirect('/profile');
  } catch (err) {
    return next(err);
  }
}

function getCheckInboxPage(req, res) {
  const pending = (req.session && req.session.pendingVerification) || null;
  const mailConfigured = mailService.isSmtpConfigured();

  return res.render('auth/check-inbox', {
    title: 'Verify Your Email — LostFinder Bangladesh',
    pendingEmail: pending ? pending.email : null,
    mailConfigured: pending ? pending.mailConfigured : mailConfigured,
    mailSent: pending ? pending.mailSent : false,
    mailError: pending ? pending.mailError : null,
    devVerifyUrl: !env.isProd && pending ? pending.devVerifyUrl : null
  });
}

async function getVerifyEmail(req, res, next) {
  try {
    const rawToken = String(req.query.token || '').trim();
    if (!VERIFY_TOKEN_REGEX.test(rawToken)) {
      return res.status(400).render('auth/verify-email-result', {
        title: 'Invalid Verification Link — LostFinder Bangladesh',
        outcome: 'invalid',
        message: 'This verification link is invalid or has already been used.'
      });
    }

    const tokenHash = sha256(rawToken);
    const user = await db.queryOne(
      `SELECT id, full_name, email, is_email_verified, email_verification_expires_at,
              is_phone_verified, is_identity_verified, account_status
       FROM users
       WHERE email_verification_token_hash = ? AND deleted_at IS NULL`,
      [tokenHash]
    );

    if (!user || Number(user.is_email_verified) === 1 || user.account_status !== 'active') {
      return res.status(400).render('auth/verify-email-result', {
        title: 'Invalid Verification Link — LostFinder Bangladesh',
        outcome: 'invalid',
        message: 'This verification link is invalid or has already been used.'
      });
    }

    const expiresAtMs = parseUtcDateTime(user.email_verification_expires_at);
    if (!expiresAtMs || expiresAtMs < Date.now()) {
      await db.execute(
        'UPDATE users SET email_verification_token_hash = NULL, email_verification_expires_at = NULL WHERE id = ? AND email_verification_token_hash = ?',
        [user.id, tokenHash]
      );
      return res.status(410).render('auth/verify-email-result', {
        title: 'Verification Link Expired — LostFinder Bangladesh',
        outcome: 'expired',
        message: 'This email verification link has expired. Please request a fresh verification link below.'
      });
    }

    const verifiedAtUtc = toUtcDateTime(Date.now());
    const updateRes = await db.execute(
      `UPDATE users
       SET is_email_verified = 1,
           email_verified_at = ?,
           email_verification_token_hash = NULL,
           email_verification_expires_at = NULL,
           verification_attempts = 0,
           user_verification_status = CASE
             WHEN is_identity_verified = 1 THEN 'identity_verified'
             WHEN is_phone_verified = 1 THEN 'phone_verified'
             ELSE 'email_verified'
           END
       WHERE id = ? AND email_verification_token_hash = ?`,
      [verifiedAtUtc, user.id, tokenHash]
    );

    if (!updateRes || Number(updateRes.affectedRows) !== 1) {
      return res.status(400).render('auth/verify-email-result', {
        title: 'Invalid Verification Link — LostFinder Bangladesh',
        outcome: 'invalid',
        message: 'This verification link is invalid or has already been used.'
      });
    }

    if (req.session && req.session.pendingVerification) {
      delete req.session.pendingVerification;
    }

    await auditService.logAudit({
      actorId: user.id,
      action: 'user.email_verified',
      entityType: 'user',
      entityId: user.id,
      req
    });

    return res.status(200).render('auth/verify-email-result', {
      title: 'Email Verified — LostFinder Bangladesh',
      outcome: 'success',
      message: 'Your email address has been verified successfully. You can now log in to your LostFinder Bangladesh account.'
    });
  } catch (err) {
    return next(err);
  }
}

function getResendVerificationPage(req, res) {
  return res.render('auth/resend-verification', {
    title: 'Resend Verification Email — LostFinder Bangladesh',
    errors: [],
    submitted: false,
    email: req.query.email ? String(req.query.email).trim().toLowerCase() : '',
    mailConfigured: mailService.isSmtpConfigured(),
    mailSent: false,
    cooldownSeconds: 0,
    devVerifyUrl: null
  });
}

async function postResendVerification(req, res, next) {
  try {
    const errors = validationResult(req);
    const rawEmail = String(req.body.email || '').trim().toLowerCase();
    const mailConfigured = mailService.isSmtpConfigured();

    if (!errors.isEmpty()) {
      return res.status(400).render('auth/resend-verification', {
        title: 'Resend Verification Email — LostFinder Bangladesh',
        errors: errors.array(),
        submitted: false,
        email: rawEmail,
        mailConfigured,
        mailSent: false,
        cooldownSeconds: 0,
        devVerifyUrl: null
      });
    }

    const user = await db.queryOne(
      `SELECT id, full_name, email, is_email_verified, account_status,
              email_verification_sent_at, verification_attempts
       FROM users
       WHERE email = ? AND deleted_at IS NULL`,
      [rawEmail]
    );

    // Non-enumerating response when email does not exist, is already verified, or is inactive
    if (!user || Number(user.is_email_verified) === 1 || user.account_status !== 'active') {
      return res.status(200).render('auth/resend-verification', {
        title: 'Resend Verification Email — LostFinder Bangladesh',
        errors: [],
        submitted: true,
        email: rawEmail,
        mailConfigured,
        mailSent: mailConfigured,
        cooldownSeconds: 0,
        devVerifyUrl: null
      });
    }

    const lastSentMs = parseUtcDateTime(user.email_verification_sent_at);
    const elapsedMs = lastSentMs ? Date.now() - lastSentMs : Number.MAX_SAFE_INTEGER;

    // Reset attempt counter if last send was over 24 hours ago
    let currentAttempts = Number(user.verification_attempts || 0);
    if (lastSentMs && elapsedMs > EMAIL_VERIFY_TTL_MS && currentAttempts > 0) {
      await db.execute('UPDATE users SET verification_attempts = 0 WHERE id = ?', [user.id]);
      currentAttempts = 0;
    }

    if (currentAttempts >= MAX_VERIFICATION_ATTEMPTS) {
      return res.status(429).render('auth/resend-verification', {
        title: 'Resend Verification Email — LostFinder Bangladesh',
        errors: [{ msg: 'Maximum verification email attempts reached for this account. Please wait 24 hours or contact support.' }],
        submitted: false,
        email: rawEmail,
        mailConfigured,
        mailSent: false,
        cooldownSeconds: 0,
        devVerifyUrl: null
      });
    }

    if (lastSentMs && elapsedMs < RESEND_COOLDOWN_MS) {
      const cooldownSeconds = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000));
      return res.status(429).render('auth/resend-verification', {
        title: 'Resend Verification Email — LostFinder Bangladesh',
        errors: [{ msg: `Please wait ${cooldownSeconds} second(s) before requesting another verification email.` }],
        submitted: false,
        email: rawEmail,
        mailConfigured,
        mailSent: false,
        cooldownSeconds,
        devVerifyUrl: null
      });
    }

    const issued = await issueEmailVerificationToken(user, req, { incrementAttempts: true });

    await auditService.logAudit({
      actorId: user.id,
      action: 'user.verification_resent',
      entityType: 'user',
      entityId: user.id,
      req
    });

    return res.status(200).render('auth/resend-verification', {
      title: 'Resend Verification Email — LostFinder Bangladesh',
      errors: issued.mailError ? [{ msg: 'Email delivery failed temporarily. Please try again shortly.' }] : [],
      submitted: !issued.mailError,
      email: rawEmail,
      mailConfigured: issued.mailConfigured,
      mailSent: issued.mailSent,
      cooldownSeconds: 0,
      devVerifyUrl: issued.devVerifyUrl
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getLoginPage,
  getRegisterPage,
  postRegister,
  postLogin,
  postLogout,
  getCheckInboxPage,
  getVerifyEmail,
  getResendVerificationPage,
  postResendVerification,
  getForgotPasswordPage,
  postForgotPassword,
  postResetPassword,
  getProfilePage,
  postUpdateProfile,
  postRequestVerificationOtp,
  postConfirmVerificationOtp,
  issueEmailVerificationToken,
  parseUtcDateTime,
  toUtcDateTime,
  EMAIL_VERIFY_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_VERIFICATION_ATTEMPTS
};
