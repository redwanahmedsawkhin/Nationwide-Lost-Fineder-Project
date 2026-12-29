'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const privacyService = require('../../src/services/privacyService');
const aiService = require('../../src/services/aiService');

test('Privacy Service: AES-256-GCM encryption round-trip hides plaintext', () => {
  const secret = 'IMEI: 356938035643809 | Blue sticker inside cover';
  const encrypted = privacyService.encryptText(secret);
  assert.ok(encrypted && !encrypted.includes('356938035643809'));
  assert.equal(privacyService.decryptText(encrypted), secret);
  assert.equal(privacyService.encryptText(''), null);
});

test('Privacy Service: detects BD phone, email, IMEI, and NID in public text', () => {
  const sample = 'Call me at 01712345678 or test@example.com. IMEI 356938035643809 NID 1234567890';
  const res = privacyService.detectSensitiveInfo(sample);
  assert.equal(res.hasSensitiveData, true);
  const types = res.findings.map((f) => f.type);
  assert.ok(types.includes('phone_number'));
  assert.ok(types.includes('email_address'));
  assert.ok(types.includes('imei_number'));
  assert.ok(types.includes('nid_number'));
});

test('Privacy Service: public report serializer strips sensitive fields and fuzzes GPS', () => {
  const rawRow = {
    id: 1,
    case_id: 'LF-BD-2026-000001',
    item_id: 1,
    category_id: 1,
    item_name: 'Found Phone',
    description: 'Found near station',
    unique_characteristics: 'SECRET MARKING',
    latitude: 23.8103456,
    longitude: 90.4125789,
    found_date: '2026-12-20',
    report_status: 'published',
    reporter_name: 'Nusrat Jahan',
    email: 'nusrat@private.bd',
    phone: '+8801811000102',
    hidden_characteristics_encrypted: 'abc:def:123'
  };

  const pub = privacyService.serializePublicReport(rawRow, 'found');
  assert.equal(pub.email, undefined);
  assert.equal(pub.phone, undefined);
  assert.equal(pub.hidden_characteristics_encrypted, undefined);
  assert.equal(pub.unique_characteristics, null); // Found reports withhold unique characteristics publicly
  assert.equal(pub.public_latitude, 23.81);
  assert.equal(pub.public_longitude, 90.41);
  assert.equal(pub.reporter_display_name, 'Nusrat');
});

test('AI Service: scam message detector flags advance-fee requests', () => {
  const scam = aiService.scanMessageForScamSignals('Please send 500 taka via bKash advance fee first');
  assert.equal(scam.flagged, true);

  const safe = aiService.scanMessageForScamSignals('Let us meet at Shahbagh Police Helpdesk at 3 PM');
  assert.equal(safe.flagged, false);
});
