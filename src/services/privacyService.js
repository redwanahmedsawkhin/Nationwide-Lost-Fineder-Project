'use strict';

const crypto = require('crypto');
const env = require('../config/environment');

const ALGO = 'aes-256-gcm';

function getKeyBuffer() {
  const hex = env.encryption.keyHex;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  return crypto.createHash('sha256').update(String(hex)).digest();
}

function encryptText(plaintext) {
  if (plaintext === null || plaintext === undefined || String(plaintext).trim() === '') {
    return null;
  }
  const key = getKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptText(payload) {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  try {
    const [ivHex, tagHex, dataHex] = parts;
    const key = getKeyBuffer();
    const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  } catch (_) {
    return null;
  }
}

/**
 * Detects potentially sensitive information (BD phone numbers, email addresses,
 * NID numbers, IMEI numbers, bank/card numbers, passport numbers) before public posting.
 */
function detectSensitiveInfo(text) {
  if (!text || typeof text !== 'string') {
    return { hasSensitiveData: false, findings: [] };
  }
  const findings = [];

  const patterns = [
    {
      type: 'phone_number',
      label: 'Phone Number',
      regex: /(?:\+?880|0)1[3-9]\d{2}[-\s]?\d{6}\b/g,
      advice: 'Remove personal phone numbers from public descriptions. Use LostFinder secure chat instead.'
    },
    {
      type: 'email_address',
      label: 'Email Address',
      regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
      advice: 'Remove personal email addresses from public text.'
    },
    {
      type: 'imei_number',
      label: 'Possible IMEI Number (15 digits)',
      regex: /\b\d{15}\b/g,
      advice: 'Never post IMEI numbers publicly. Place them in Private Identifying Details.'
    },
    {
      type: 'nid_number',
      label: 'Possible NID / Smart Card Number (10, 13, or 17 digits)',
      regex: /\b(?:\d{10}|\d{13}|\d{17})\b/g,
      advice: 'Never expose National ID numbers publicly.'
    },
    {
      type: 'bank_card',
      label: 'Possible Bank / Card Number',
      regex: /\b(?:\d[ -]*?){16}\b/g,
      advice: 'Remove bank or card numbers immediately.'
    },
    {
      type: 'passport_number',
      label: 'Possible Passport Number',
      regex: /\b[A-Z]{1,2}\d{7}\b/g,
      advice: 'Keep passport numbers in private verification fields only.'
    }
  ];

  for (const p of patterns) {
    const matches = text.match(p.regex);
    if (matches && matches.length > 0) {
      findings.push({
        type: p.type,
        label: p.label,
        count: matches.length,
        advice: p.advice
      });
    }
  }

  return {
    hasSensitiveData: findings.length > 0,
    findings
  };
}

/**
 * Fuzzes exact coordinates (~1.1km precision) for public map views so exact
 * residential or handover locations are never exposed publicly.
 */
function fuzzCoordinate(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return null;
  }
  return Math.round(Number(value) * 100) / 100;
}

/**
 * Masks sensitive strings for display (e.g., phone/email in owner-only summaries).
 */
function maskPhone(phone) {
  if (!phone) return null;
  const s = String(phone).replace(/\s+/g, '');
  if (s.length < 6) return '***';
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}

function maskEmail(email) {
  if (!email || !email.includes('@')) return null;
  const [local, domain] = email.split('@');
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

/**
 * Safe public serializer for Lost & Found reports.
 * Strictly strips private identifying details, phone/email, exact coordinates,
 * and private verification metadata.
 */
function serializePublicReport(row, reportType) {
  if (!row) return null;
  const isLost = reportType === 'lost';
  return {
    id: row.id,
    report_type: reportType,
    case_id: row.case_id,
    item_id: row.item_id,
    category_id: row.category_id,
    category_name: row.category_name || null,
    category_icon: row.category_icon || 'bi-box-seam',
    item_name: row.item_name,
    brand: row.brand || null,
    model: row.model || null,
    color: row.color || null,
    description: row.description,
    // Unique characteristics are shown on Lost reports (helpful for finders),
    // but withheld/sanitized on Found reports where private details are stored separately.
    unique_characteristics: isLost ? (row.unique_characteristics || null) : null,
    division_id: row.division_id,
    division_name: row.division_name || null,
    district_id: row.district_id,
    district_name: row.district_name || null,
    upazila_id: row.upazila_id || null,
    upazila_name: row.upazila_name || null,
    local_area_id: row.local_area_id || null,
    local_area_name: row.local_area_name || null,
    approximate_location: row.approximate_location,
    public_latitude: fuzzCoordinate(row.latitude),
    public_longitude: fuzzCoordinate(row.longitude),
    event_date: isLost ? row.lost_date : row.found_date,
    event_time: isLost ? (row.lost_time || null) : (row.found_time || null),
    report_status: row.report_status,
    reporter_display_name: row.reporter_name ? row.reporter_name.split(' ')[0] : 'Community Member',
    reporter_verified_phone: Boolean(row.reporter_phone_verified),
    reporter_verified_email: Boolean(row.reporter_email_verified),
    reporter_recovery_count: Number(row.reporter_recovery_count || 0),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function serializePublicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    display_name: user.full_name ? user.full_name.split(' ')[0] : 'Member',
    user_verification_status: user.user_verification_status,
    is_email_verified: Boolean(user.is_email_verified),
    is_phone_verified: Boolean(user.is_phone_verified),
    is_identity_verified: Boolean(user.is_identity_verified),
    recovery_count: Number(user.recovery_count || 0)
  };
}

module.exports = {
  encryptText,
  decryptText,
  detectSensitiveInfo,
  fuzzCoordinate,
  maskPhone,
  maskEmail,
  serializePublicReport,
  serializePublicUser
};
