'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const env = require('../config/environment');
const { getSmtpConfig, loadRootEnv } = require('../config/smtp');

const DEV_OUTBOX_PATH = path.resolve(env.rootDir, 'storage', 'dev-email-outbox.json');

function appendDevOutboxEntry(entry) {
  if (env.isProd || env.isServerless || process.env.NODE_ENV === 'production') return;
  try {
    const dir = path.dirname(DEV_OUTBOX_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    let list = [];
    if (fs.existsSync(DEV_OUTBOX_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(DEV_OUTBOX_PATH, 'utf8'));
      if (Array.isArray(parsed)) list = parsed;
    }
    list.unshift({
      id: `outbox_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      to: String(entry.to || ''),
      subject: String(entry.subject || ''),
      preview: String(entry.text || '').replace(/token=[0-9a-f]{32,}/gi, 'token=[LOCAL_PREVIEW_TOKEN]').slice(0, 320),
      mode: entry.mode || 'local_preview'
    });
    fs.writeFileSync(DEV_OUTBOX_PATH, JSON.stringify(list.slice(0, 30), null, 2), 'utf8');
  } catch (_) {
    // Non-fatal in dev
  }
}

function getDevOutboxEntries(limit = 20) {
  if (env.isProd || env.isServerless || process.env.NODE_ENV === 'production') return [];
  try {
    if (!fs.existsSync(DEV_OUTBOX_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(DEV_OUTBOX_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed.slice(0, limit) : [];
  } catch (_) {
    return [];
  }
}

let cachedTransporter = null;
let cachedSignature = '';
let cachedIsLiveSmtp = false;

const diagnostics = {
  lastConnectionStatus: 'untested', // 'untested' | 'success' | 'failed'
  lastConnectionCheckedAt: null,
  lastDeliveryAttemptAt: null,
  lastDeliveryStatus: 'none', // 'none' | 'success' | 'failed' | 'unavailable'
  lastErrorCategory: null,
  lastErrorSanitized: null
};

function getMailConfig(options = {}) {
  return getSmtpConfig(options);
}

function isSmtpConfigured() {
  return getSmtpConfig().fullyConfigured;
}

function hasPartialSmtpConfig() {
  return getSmtpConfig().partialConfig;
}

function sanitizeSmtpError(err, cfg = getSmtpConfig()) {
  const raw = String((err && (err.response || err.message)) || 'SMTP operation failed');
  let safe = raw;
  for (const secret of [cfg.pass, cfg.user]) {
    if (secret && secret.length >= 4) {
      safe = safe.split(secret).join('[REDACTED]');
    }
  }
  safe = safe.replace(/[0-9a-f]{32,}/gi, '[REDACTED_TOKEN]').slice(0, 260);

  const code = String((err && err.code) || '').toUpperCase();
  const responseCode = Number((err && err.responseCode) || 0);

  let category = 'unknown';
  let summary = 'SMTP delivery failed. Check server SMTP settings and provider logs.';

  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534 || /auth|username and password|invalid login|app password/i.test(raw)) {
    category = 'auth_failed';
    summary = 'SMTP authentication failed (check SMTP_USER and SMTP_PASS / App Password).';
  } else if (code === 'ESOCKET' || code === 'ETLS' || /tls|ssl|wrong version number|certificate/i.test(raw)) {
    category = 'tls_error';
    summary = 'SMTP TLS/SSL handshake failed (check SMTP_PORT and SMTP_SECURE: port 465 uses true, port 587 uses false).';
  } else if (code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'ENOTFOUND' || code === 'ECONNREFUSED' || /timeout|enotfound|econnrefused/i.test(raw)) {
    category = 'connection_failed';
    summary = 'Could not connect to SMTP host/port (check SMTP_HOST, SMTP_PORT, and outbound firewall).';
  } else if (responseCode >= 550 && responseCode < 560) {
    category = 'recipient_rejected';
    summary = 'SMTP server rejected the sender or recipient address (verify MAIL_FROM domain and recipient email).';
  }

  return { category, summary, detail: safe };
}

function resetTransporter() {
  cachedTransporter = null;
  cachedSignature = '';
  cachedIsLiveSmtp = false;
}

function getTransporter({ reloadEnv = false } = {}) {
  const cfg = getSmtpConfig({ reloadEnv });
  const live = cfg.fullyConfigured;
  const sig = live ? `${cfg.host}:${cfg.port}:${cfg.secure}:${cfg.user}:${cfg.pass.length}` : 'local_json';

  if (cachedTransporter && cachedSignature === sig) {
    return { transport: cachedTransporter, live, cfg };
  }

  if (live) {
    cachedTransporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: {
        user: cfg.user,
        pass: cfg.pass
      }
    });
    cachedIsLiveSmtp = true;
  } else {
    cachedTransporter = nodemailer.createTransport({
      jsonTransport: true
    });
    cachedIsLiveSmtp = false;
  }
  cachedSignature = sig;
  return { transport: cachedTransporter, live, cfg };
}

// Eagerly initialize Nodemailer transporter after root .env is loaded
getTransporter();

async function verifySmtpConnection() {
  resetTransporter();
  const { transport, live, cfg } = getTransporter({ reloadEnv: true });
  diagnostics.lastConnectionCheckedAt = new Date().toISOString();

  if (!live) {
    const missing = [];
    if (!cfg.hostConfigured) missing.push('SMTP_HOST');
    if (!cfg.userConfigured) missing.push('SMTP_USER');
    if (!cfg.passConfigured) missing.push('SMTP_PASS');
    diagnostics.lastConnectionStatus = 'failed';
    diagnostics.lastErrorCategory = 'missing_credentials';
    diagnostics.lastErrorSanitized = `Missing required SMTP environment variable(s) in ${cfg.envFilePath}: ${missing.join(', ')}.`;
    return {
      ok: false,
      category: 'missing_credentials',
      message: diagnostics.lastErrorSanitized
    };
  }

  try {
    await transport.verify();
    diagnostics.lastConnectionStatus = 'success';
    diagnostics.lastErrorCategory = null;
    diagnostics.lastErrorSanitized = null;
    return {
      ok: true,
      category: null,
      message: `SMTP connection verified successfully (${cfg.host}:${cfg.port}, secure=${cfg.secure}).`
    };
  } catch (err) {
    const clean = sanitizeSmtpError(err, cfg);
    diagnostics.lastConnectionStatus = 'failed';
    diagnostics.lastErrorCategory = clean.category;
    diagnostics.lastErrorSanitized = `${clean.summary} [${clean.category}]`;
    return {
      ok: false,
      category: clean.category,
      message: diagnostics.lastErrorSanitized
    };
  }
}

async function sendEmail({ to, subject, text, html }) {
  const { transport, live, cfg } = getTransporter();
  diagnostics.lastDeliveryAttemptAt = new Date().toISOString();

  if (!live) {
    try {
      const info = await transport.sendMail({
        from: cfg.from,
        to,
        subject,
        text,
        html: html || `<p>${String(text || '').replace(/\n/g, '<br>')}</p>`
      });
      const missing = [];
      if (!cfg.hostConfigured) missing.push('SMTP_HOST');
      if (!cfg.userConfigured) missing.push('SMTP_USER');
      if (!cfg.passConfigured) missing.push('SMTP_PASS');

      diagnostics.lastDeliveryStatus = 'unavailable';
      diagnostics.lastErrorCategory = 'missing_credentials';
      diagnostics.lastErrorSanitized = `SMTP not fully configured (missing: ${missing.join(', ')}).`;

      appendDevOutboxEntry({ to, subject, text, mode: 'local_preview' });

      if (!env.isTest && !env.isProd) {
        console.log(`[Mail:LocalFallback] Simulated preview only (no external email sent) | Subject="${subject}"`);
      }
      return {
        sent: false,
        simulated: true,
        mode: 'local_preview',
        category: 'missing_credentials',
        messageId: info.messageId
      };
    } catch (err) {
      return { sent: false, simulated: false, mode: 'local_preview', category: 'unknown', error: err.message };
    }
  }

  try {
    const info = await transport.sendMail({
      from: cfg.from,
      to,
      subject,
      text,
      html: html || `<p>${String(text || '').replace(/\n/g, '<br>')}</p>`
    });
    diagnostics.lastDeliveryStatus = 'success';
    diagnostics.lastConnectionStatus = 'success';
    diagnostics.lastErrorCategory = null;
    diagnostics.lastErrorSanitized = null;
    return {
      sent: true,
      simulated: false,
      mode: 'smtp',
      category: null,
      messageId: info.messageId
    };
  } catch (err) {
    const clean = sanitizeSmtpError(err, cfg);
    diagnostics.lastDeliveryStatus = 'failed';
    diagnostics.lastConnectionStatus = 'failed';
    diagnostics.lastErrorCategory = clean.category;
    diagnostics.lastErrorSanitized = `${clean.summary} [${clean.category}]`;
    console.error(`[Mail] SMTP delivery failed (${clean.category}):`, clean.detail);
    return {
      sent: false,
      simulated: false,
      mode: 'smtp',
      category: clean.category,
      error: clean.summary
    };
  }
}

async function sendTestEmail(toEmail) {
  const target = String(toEmail || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
    return { ok: false, category: 'invalid_recipient', message: 'Please enter a valid recipient email address.' };
  }
  resetTransporter();
  const cfg = getSmtpConfig({ reloadEnv: true });
  if (!cfg.fullyConfigured) {
    const missing = [!cfg.hostConfigured && 'SMTP_HOST', !cfg.userConfigured && 'SMTP_USER', !cfg.passConfigured && 'SMTP_PASS'].filter(Boolean);
    return {
      ok: false,
      category: 'missing_credentials',
      message: `Cannot send test email: missing ${missing.join(', ')} in ${cfg.envFilePath}.`
    };
  }

  const res = await sendEmail({
    to: target,
    subject: 'LostFinder Bangladesh — Admin SMTP Diagnostic Test',
    text: `This is a live SMTP diagnostic test email sent from LostFinder Bangladesh at ${new Date().toISOString()}.\n\nIf you received this message, SMTP delivery is working properly.`,
    html: `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;color:#172033;">
      <h2 style="color:#163A5F;">SMTP Diagnostic Test Successful</h2>
      <p>This test email was dispatched from the <strong>LostFinder Bangladesh</strong> Admin Panel at <code>${new Date().toISOString()}</code>.</p>
      <p style="font-size:13px;color:#64748B;">No verification tokens or secrets are included in this message.</p>
    </div>`
  });

  if (res.sent) {
    return {
      ok: true,
      category: null,
      message: `Test email dispatched via SMTP to ${target}. Please check the target inbox (and spam folder) to confirm delivery.`
    };
  }
  return {
    ok: false,
    category: res.category || 'unknown',
    message: res.error || 'SMTP test email delivery failed.'
  };
}

function getSmtpDiagnostics({ reloadEnv = false } = {}) {
  const { live, cfg } = getTransporter({ reloadEnv });
  return {
    hostConfigured: cfg.hostConfigured,
    userConfigured: cfg.userConfigured,
    passConfigured: cfg.passConfigured,
    fullyConfigured: cfg.fullyConfigured,
    partialConfig: cfg.partialConfig,
    port: cfg.port,
    secure: cfg.secure,
    fromConfigured: Boolean(cfg.from),
    envFilePath: cfg.envFilePath,
    envFileExists: cfg.envFileExists,
    nodemailerInitialized: Boolean(cachedTransporter && live && cachedIsLiveSmtp),
    envFiles: {
      projectEnvExists: cfg.envFileExists
    },
    lastConnectionStatus: diagnostics.lastConnectionStatus,
    lastConnectionCheckedAt: diagnostics.lastConnectionCheckedAt,
    lastDeliveryAttemptAt: diagnostics.lastDeliveryAttemptAt,
    lastDeliveryStatus: diagnostics.lastDeliveryStatus,
    lastErrorCategory: diagnostics.lastErrorCategory,
    lastErrorSanitized: diagnostics.lastErrorSanitized
  };
}

function reloadProjectEnv() {
  if (process.env.NODE_ENV !== 'test') {
    loadRootEnv({ forceReloadSmtp: true });
  }
  resetTransporter();
  getTransporter();
}

module.exports = {
  sendEmail,
  isSmtpConfigured,
  hasPartialSmtpConfig,
  getMailConfig,
  getSmtpDiagnostics,
  verifySmtpConnection,
  sendTestEmail,
  resetTransporter,
  reloadProjectEnv,
  sanitizeSmtpError,
  getDevOutboxEntries
};
