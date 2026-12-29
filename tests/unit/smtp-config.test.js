'use strict';

process.env.NODE_ENV = 'test';

const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const smtpConfig = require('../../src/config/smtp');
const mailService = require('../../src/services/mailService');

test('Centralized SMTP Config: resolves exact project-root .env path regardless of process.cwd()', () => {
  const expected = path.resolve(__dirname, '..', '..', '.env');
  assert.equal(smtpConfig.ENV_FILE_PATH, expected);
  const cfg = smtpConfig.getSmtpConfig();
  assert.equal(cfg.envFilePath, expected);
  assert.equal(cfg.port, 587);
  assert.equal(cfg.secure, false);
});

test('Centralized SMTP Config: detects SMTP_HOST/USER/PASS, initializes live Nodemailer transporter, and never exposes secrets in diagnostics', () => {
  const prev = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS
  };

  try {
    process.env.SMTP_HOST = 'smtp.gmail.com';
    process.env.SMTP_PORT = '587';
    process.env.SMTP_SECURE = 'false';
    process.env.SMTP_USER = 'synthetic.sender@gmail.com';
    process.env.SMTP_PASS = 'abcdefghijklmnop';

    mailService.resetTransporter();
    const diag = mailService.getSmtpDiagnostics();

    assert.equal(diag.hostConfigured, true);
    assert.equal(diag.userConfigured, true);
    assert.equal(diag.passConfigured, true);
    assert.equal(diag.fullyConfigured, true);
    assert.equal(diag.port, 587);
    assert.equal(diag.secure, false);
    assert.equal(diag.nodemailerInitialized, true);

    // Ensure raw secrets NEVER appear anywhere in diagnostic payload
    const serialized = JSON.stringify(diag);
    assert.doesNotMatch(serialized, /abcdefghijklmnop/);
    assert.doesNotMatch(serialized, /synthetic\.sender@gmail\.com/);
    assert.doesNotMatch(serialized, /smtp\.gmail\.com/);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    mailService.resetTransporter();
  }
});
