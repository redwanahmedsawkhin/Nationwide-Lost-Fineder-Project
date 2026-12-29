'use strict';

const rateLimit = require('express-rate-limit');
const env = require('../config/environment');

function userOrIpKeyGenerator(req) {
  if (req && req.user && req.user.id) {
    return `user:${req.user.id}`;
  }
  return `ip:${req ? (req.ip || 'unknown') : 'unknown'}`;
}

function createLimiter({ windowMs, max, message, perUser = false }) {
  const opts = {
    windowMs,
    max: () => {
      if (env.isTest && process.env.TEST_ENFORCE_RATE_LIMIT !== 'true') {
        return 10000;
      }
      if (env.isTest && process.env.TEST_RATE_LIMIT_MAX) {
        const parsed = parseInt(process.env.TEST_RATE_LIMIT_MAX, 10);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
      return max;
    },
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      if (req.originalUrl.startsWith('/api/') || (req.headers.accept && req.headers.accept.includes('application/json'))) {
        return res.status(429).json({ error: message });
      }
      return res.status(429).render('pages/error', {
        title: 'Too Many Requests — LostFinder Bangladesh',
        statusCode: 429,
        message
      });
    }
  };
  if (perUser) {
    opts.keyGenerator = userOrIpKeyGenerator;
  }
  return rateLimit(opts);
}

/**
 * Memory-bounded sliding-window rate limiter for Socket.IO events (per authenticated user ID).
 */
function createSocketRateLimiter({ windowMs = 60 * 1000, max = 20 } = {}) {
  const buckets = new Map();

  function consume(key) {
    const now = Date.now();
    const limit =
      env.isTest && process.env.TEST_ENFORCE_RATE_LIMIT !== 'true'
        ? 10000
        : (env.isTest && process.env.TEST_SOCKET_RATE_LIMIT_MAX
          ? parseInt(process.env.TEST_SOCKET_RATE_LIMIT_MAX, 10) || max
          : max);

    // Opportunistic pruning to prevent unbounded memory growth
    if (buckets.size > 5000) {
      for (const [k, timestamps] of buckets.entries()) {
        const fresh = timestamps.filter((t) => now - t < windowMs);
        if (fresh.length === 0) buckets.delete(k);
        else buckets.set(k, fresh);
      }
    }

    const existing = (buckets.get(key) || []).filter((t) => now - t < windowMs);
    if (existing.length >= limit) {
      buckets.set(key, existing);
      const retryAfterMs = Math.max(1000, windowMs - (now - existing[0]));
      return { allowed: false, remaining: 0, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
    }
    existing.push(now);
    buckets.set(key, existing);
    return { allowed: true, remaining: Math.max(0, limit - existing.length), retryAfterSec: 0 };
  }

  function reset() {
    buckets.clear();
  }

  return { consume, reset };
}

const authLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many authentication attempts. Please wait 15 minutes and try again.'
});

const registerLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many registration attempts from this IP. Please wait 15 minutes and try again.'
});

const verifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many email verification attempts. Please wait 15 minutes and try again.'
});

const resendVerifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many verification email requests. Please wait 15 minutes and try again.'
});

const resetPasswordLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many password reset attempts. Please wait 15 minutes and try again.'
});

const otpVerifyLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  perUser: true,
  message: 'Too many verification OTP attempts. Please wait 15 minutes and try again.'
});

const reportCreateLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  perUser: true,
  message: 'Too many reports submitted in a short period. Please wait a few minutes before submitting another report.'
});

const claimCreateLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  perUser: true,
  message: 'Too many ownership claim submissions in a short period. Please wait a few minutes and try again.'
});

const claimActionLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  perUser: true,
  message: 'Too many claim actions in a short period. Please wait a few minutes and try again.'
});

const apiLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Rate limit exceeded. Please try again shortly.'
});

const aiLimiter = createLimiter({
  windowMs: 10 * 60 * 1000,
  max: 40,
  perUser: true,
  message: 'Too many AI assistant requests. Please wait a few minutes or fill the form manually.'
});

const socketChatLimiter = createSocketRateLimiter({
  windowMs: 60 * 1000,
  max: 20
});

module.exports = {
  createLimiter,
  createSocketRateLimiter,
  authLimiter,
  registerLimiter,
  verifyLimiter,
  resendVerifyLimiter,
  resetPasswordLimiter,
  otpVerifyLimiter,
  reportCreateLimiter,
  claimCreateLimiter,
  claimActionLimiter,
  apiLimiter,
  aiLimiter,
  socketChatLimiter
};
