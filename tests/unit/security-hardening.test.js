'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const env = require('../../src/config/environment');
const smsService = require('../../src/services/smsService');

test('Production Config Validation: rejects weak, missing, or identical secrets and non-HTTPS APP_URL', () => {
  const hexA = crypto.randomBytes(32).toString('hex');
  const hexB = crypto.randomBytes(32).toString('hex');

  // Weak non-hex secret rejected
  assert.throws(() => {
    env.buildConfig({
      NODE_ENV: 'production',
      APP_URL: 'https://lostfinder.example.com',
      SESSION_SECRET: 'not-a-64-char-hex-secret',
      DATA_ENCRYPTION_KEY: hexB,
      DB_CLIENT: 'mysql',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'lostfinder_db',
      DB_USER: 'app_user',
      DB_PASSWORD: 'strong_db_password'
    });
  }, /SESSION_SECRET must be a fresh 64-character hexadecimal/);

  // Identical SESSION_SECRET and DATA_ENCRYPTION_KEY rejected
  assert.throws(() => {
    env.buildConfig({
      NODE_ENV: 'production',
      APP_URL: 'https://lostfinder.example.com',
      SESSION_SECRET: hexA,
      DATA_ENCRYPTION_KEY: hexA,
      DB_CLIENT: 'mysql',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'lostfinder_db',
      DB_USER: 'app_user',
      DB_PASSWORD: 'strong_db_password'
    });
  }, /must be distinct values/);

  // Non-HTTPS APP_URL rejected in production
  assert.throws(() => {
    env.buildConfig({
      NODE_ENV: 'production',
      APP_URL: 'http://lostfinder.example.com',
      SESSION_SECRET: hexA,
      DATA_ENCRYPTION_KEY: hexB,
      DB_CLIENT: 'mysql',
      DB_HOST: '127.0.0.1',
      DB_NAME: 'lostfinder_db',
      DB_USER: 'app_user',
      DB_PASSWORD: 'strong_db_password'
    });
  }, /APP_URL must start with "https:\/\/"/);

  // SQLite rejected in production
  assert.throws(() => {
    env.buildConfig({
      NODE_ENV: 'production',
      APP_URL: 'https://lostfinder.example.com',
      SESSION_SECRET: hexA,
      DATA_ENCRYPTION_KEY: hexB,
      DB_CLIENT: 'sqlite'
    });
  }, /DB_CLIENT must be "mysql"/);

  // Valid production configuration passes with secure cookies & trust proxy enabled
  const validProd = env.buildConfig({
    NODE_ENV: 'production',
    APP_URL: 'https://lostfinder.example.com',
    TRUST_PROXY: '1',
    SESSION_SECRET: hexA,
    DATA_ENCRYPTION_KEY: hexB,
    DB_CLIENT: 'mysql',
    DB_HOST: '127.0.0.1',
    DB_NAME: 'lostfinder_db',
    DB_USER: 'app_user',
    DB_PASSWORD: 'strong_db_password'
  });
  assert.equal(validProd.isProd, true);
  assert.equal(validProd.session.cookieSecure, true);
  assert.equal(validProd.trustProxy, 1);
  assert.equal(validProd.db.autoFallback, false);
});

test('SMS Service: local fallback returns simulated status cleanly without crashing', async () => {
  const res = await smsService.sendOtpSms({
    phone: '+8801712345678',
    message: 'Test code'
  });
  if (!smsService.isLiveSmsConfigured()) {
    assert.equal(res.sent, false);
    assert.equal(res.simulated, true);
    assert.equal(res.mode, 'local_simulated');
  }
});
