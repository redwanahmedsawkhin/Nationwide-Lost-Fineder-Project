'use strict';

const db = require('../config/database');
const privacyService = require('./privacyService');
const matchingService = require('./matchingService');
const textMatching = require('./ai/textMatchingService');
const categoryPredictionService = require('./ai/categoryPredictionService');

const KNOWN_BRANDS = [
  'Samsung', 'Apple', 'iPhone', 'Xiaomi', 'Redmi', 'Realme', 'Oppo', 'Vivo', 'OnePlus',
  'Nokia', 'Tecno', 'Infinix', 'Walton', 'Symphony', 'Motorola', 'Huawei', 'Google Pixel',
  'HP', 'Dell', 'Lenovo', 'Asus', 'Acer', 'MacBook', 'Sony', 'Casio', 'Rolex', 'Seiko',
  'Titan', 'Apex', 'Bata', 'Lotto', 'Nike', 'Adidas', 'Canon', 'Nikon', 'Honda', 'Hero', 'Duranta'
];

const CATEGORY_KEYWORDS = [
  { slug: 'mobile-phones', keywords: ['phone', 'mobile', 'smartphone', 'iphone', 'samsung', 'xiaomi', 'redmi', 'realme', 'oppo', 'vivo', 'oneplus', 'handset', 'মোবাইল', 'ফোন'] },
  { slug: 'wallets', keywords: ['wallet', 'purse', 'moneybag', 'cardholder', 'মানিব্যাগ', 'ওয়ালেট'] },
  { slug: 'bags', keywords: ['bag', 'backpack', 'schoolbag', 'handbag', 'luggage', 'suitcase', 'briefcase', 'ব্যাগ'] },
  { slug: 'documents', keywords: ['nid', 'passport', 'certificate', 'license', 'licence', 'document', 'admit card', 'id card', 'smart card', 'পাসপোর্ট', 'ডকুমেন্ট'] },
  { slug: 'laptops', keywords: ['laptop', 'macbook', 'notebook', 'thinkpad', 'ultrabook', 'ল্যাপটপ'] },
  { slug: 'tablets', keywords: ['tablet', 'ipad', 'tab'] },
  { slug: 'watches', keywords: ['watch', 'smartwatch', 'wrist watch', 'ঘড়ি'] },
  { slug: 'keys', keywords: ['key', 'keys', 'keychain', 'car key', 'bike key', 'চাবি'] },
  { slug: 'jewelry', keywords: ['ring', 'necklace', 'bracelet', 'gold', 'earring', 'chain', 'jewelry', 'গয়না'] },
  { slug: 'electronics', keywords: ['earbud', 'airpod', 'headphone', 'charger', 'powerbank', 'camera', 'speaker', 'hard drive'] },
  { slug: 'bicycles', keywords: ['bicycle', 'cycle', 'bike', 'সাইকেল'] },
  { slug: 'clothing', keywords: ['jacket', 'coat', 'shirt', 'saree', 'panjabi', 'shoe', 'glasses', 'sunglasses'] },
  { slug: 'books', keywords: ['book', 'diary', 'notebook', 'textbook', 'বই'] },
  { slug: 'pets', keywords: ['cat', 'dog', 'bird', 'parrot', 'pet', 'বিড়াল', 'কুকুর'] },
  { slug: 'accessories', keywords: ['umbrella', 'spectacles', 'glasses', 'belt', 'cap'] }
];

const KNOWN_COLORS = [
  'Black', 'White', 'Blue', 'Navy Blue', 'Red', 'Maroon', 'Green', 'Silver',
  'Grey', 'Gray', 'Gold', 'Rose Gold', 'Brown', 'Pink', 'Yellow', 'Purple', 'Orange'
];

function isExternalAiEnabled() {
  // Phase 2 strict privacy policy: all AI runs 100% locally without uploading report data to paid cloud APIs.
  return false;
}

/**
 * Local deterministic Bangladesh-aware report parser.
 * Never fabricates missing attributes — returns null for anything not clearly present in text.
 */
async function parseReportLocally(text) {
  const raw = String(text || '').trim();
  const lower = raw.toLowerCase();
  const multilingual = textMatching.extractStructuredAttributes(raw);

  // Detect report intent (supports English, Bengali, and Banglish)
  let reportType = multilingual.reportIntent || null;
  if (!reportType) {
    if (/\b(found|picked up|recovered)\b/i.test(raw) || /পেয়েছি|পাওয়া/.test(raw)) reportType = 'found';
    else if (/\b(lost|missing|dropped|misplaced)\b/i.test(raw) || /হারিয়ে|হারানো/.test(raw)) reportType = 'lost';
  }

  // Predict category via multilingual local classifier (maps directly to existing DB categories)
  const catPrediction = await categoryPredictionService.predictCategory({ text: raw, useSemantic: false });
  const category = catPrediction.suggestedCategory || null;

  // Detect brand (supports English + Bengali brands)
  let brand = multilingual.brand || null;
  if (!brand) {
    for (const b of KNOWN_BRANDS) {
      const regex = new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (regex.test(raw)) {
        brand = b === 'iPhone' ? 'Apple' : (b === 'MacBook' ? 'Apple' : b);
        break;
      }
    }
  }

  // Detect model token right after brand (e.g., "Samsung Galaxy A54", "iPhone 13 Pro")
  let model = multilingual.model || null;
  if (!model && brand) {
    const modelRegex = new RegExp(`(?:${brand}|iPhone|MacBook|Galaxy)\\s+([A-Za-z0-9][A-Za-z0-9\\- ]{1,22})`, 'i');
    const m = raw.match(modelRegex);
    if (m && m[1]) {
      const cleaned = m[1]
        .split(/\b(near|at|in|on|yesterday|today|last|morning|evening|afternoon|night|phone|mobile|laptop)\b/i)[0]
        .trim();
      if (cleaned.length >= 2 && cleaned.length <= 25) {
        model = cleaned;
      }
    }
  }

  // Detect color (supports English, Bengali, Banglish)
  let color = multilingual.color || null;
  if (!color) {
    for (const c of KNOWN_COLORS) {
      const regex = new RegExp(`\\b${c}\\b`, 'i');
      if (regex.test(raw)) {
        color = c;
        break;
      }
    }
  }

  // Detect district / division / upazila from database
  let matchedDistrict = null;
  let matchedDivision = null;
  let matchedUpazila = null;

  const [districts] = await db.query(
    `SELECT d.id, d.name, d.division_id, dv.name AS division_name
     FROM districts d JOIN divisions dv ON d.division_id = dv.id`
  );
  for (const d of districts) {
    const rx = new RegExp(`\\b${d.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (rx.test(raw)) {
      matchedDistrict = d;
      matchedDivision = { id: d.division_id, name: d.division_name };
      break;
    }
  }

  if (matchedDistrict) {
    const [upazilas] = await db.query('SELECT id, name FROM upazilas WHERE district_id = ?', [matchedDistrict.id]);
    for (const u of upazilas) {
      if (lower.includes(u.name.toLowerCase())) {
        matchedUpazila = u;
        break;
      }
    }
  }

  // Extract approximate location phrase ("near X", "at X")
  let approximateLocation = null;
  const locMatch = raw.match(/\b(?:near|at|around|outside|inside|in front of)\s+([^.,;!?]+?)(?=\s+(?:yesterday|today|last|on\s+\d|this\s+morning|this\s+evening|around\s+\d)|\s*[.,;!?]|$)/i);
  if (locMatch && locMatch[1]) {
    approximateLocation = locMatch[1].trim().slice(0, 120);
  }

  // Extract relative date
  let eventDate = null;
  const now = new Date();
  if (/\byesterday\b/i.test(raw)) {
    const d = new Date(now.getTime() - 86400000);
    eventDate = d.toISOString().slice(0, 10);
  } else if (/\btoday\b/i.test(raw)) {
    eventDate = now.toISOString().slice(0, 10);
  } else {
    const isoMatch = raw.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    if (isoMatch) eventDate = isoMatch[1];
  }

  // Extract approximate time
  let eventTime = null;
  const explicitTime = raw.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i);
  if (explicitTime) eventTime = explicitTime[1].toUpperCase();
  else if (/\bmorning\b/i.test(raw)) eventTime = '09:00';
  else if (/\bafternoon\b/i.test(raw)) eventTime = '14:30';
  else if (/\bevening\b/i.test(raw)) eventTime = '18:30';
  else if (/\bnight\b/i.test(raw)) eventTime = '21:00';

  // Build concise item name ONLY from detected cues
  const nameParts = [color, brand, model].filter(Boolean);
  let itemName = null;
  if (nameParts.length > 0 && category) {
    const singular = category.name.replace(/s$/, '');
    itemName = `${nameParts.join(' ')} ${singular}`.trim();
  } else if (nameParts.length > 0) {
    itemName = nameParts.join(' ');
  } else if (category) {
    itemName = category.name.replace(/s$/, '');
  }

  const privacyCheck = privacyService.detectSensitiveInfo(raw);

  return {
    provider: 'local_deterministic',
    requiresUserReview: true,
    extracted: {
      report_type: reportType,
      item_name: itemName,
      category_id: category ? category.id : null,
      category_name: category ? category.name : null,
      brand,
      model,
      color,
      division_id: matchedDivision ? matchedDivision.id : null,
      division_name: matchedDivision ? matchedDivision.name : null,
      district_id: matchedDistrict ? matchedDistrict.id : null,
      district_name: matchedDistrict ? matchedDistrict.name : null,
      upazila_id: matchedUpazila ? matchedUpazila.id : null,
      upazila_name: matchedUpazila ? matchedUpazila.name : null,
      approximate_location: approximateLocation,
      event_date: eventDate,
      event_time: eventTime
    },
    privacyWarning: privacyCheck
  };
}

/**
 * Smart Report Assistant: 100% local multilingual Bangladesh-aware parser (no external AI APIs).
 */
async function assistReportExtraction(text) {
  return parseReportLocally(text);
}

/**
 * Local multilingual semantic similarity (uses local ONNX embeddings when installed,
 * falling back cleanly to deterministic trilingual Bengali/English/Banglish overlap).
 */
async function computeSemanticSimilarity(textA, textB) {
  const res = await textMatching.computeTextSimilarity(textA, textB, { computeEmbeddingsIfMissing: true });
  return {
    provider: res.method,
    score: Number(((res.score || 0) * 100).toFixed(2)),
    semanticScore: res.semanticScore === null ? null : Number((res.semanticScore * 100).toFixed(2)),
    lexicalScore: res.lexicalScore === null ? null : Number((res.lexicalScore * 100).toFixed(2)),
    matchedConcepts: res.matchedConcepts
  };
}

/**
 * Image analysis service hook (validates metadata locally; ready for vision API when configured).
 */
async function analyzeItemImageMetadata({ originalName, mimeType, fileSize }) {
  return {
    provider: isExternalAiEnabled() ? 'vision_ready_fallback' : 'local_metadata',
    status: 'analyzed_basic',
    possibleSensitiveDocument: /nid|passport|license|card|receipt/i.test(String(originalName || '')),
    mimeType,
    fileSize,
    note: 'External vision model not invoked; human verification required for sensitive document redaction.'
  };
}

/**
 * Duplicate & Fraud Pattern Assistant (Flags for HUMAN admin review — NEVER auto-bans).
 */
async function checkDuplicateAndFraudSignals({ userId, reportType, itemName, description, categoryId, districtId }) {
  const flags = [];
  const table = reportType === 'lost' ? 'lost_reports' : 'found_reports';

  // 1. Check near-duplicate recent posts by same user
  const [recent] = await db.query(
    `SELECT r.id, r.case_id, i.item_name, i.description
     FROM ${table} r
     JOIN items i ON r.item_id = i.id
     WHERE r.user_id = ? AND r.deleted_at IS NULL
     ORDER BY r.created_at DESC LIMIT 10`,
    [userId]
  );

  for (const prev of recent) {
    const nameSim = matchingService.stringSimilarity(itemName, prev.item_name) || 0;
    const descSim = matchingService.tokenOverlapSimilarity(description, prev.description) || 0;
    if (nameSim >= 0.85 && descSim >= 0.75) {
      flags.push({
        flagType: 'possible_duplicate_report',
        severity: 'medium',
        details: `Similar to existing ${reportType} report ${prev.case_id} (name ${(nameSim * 100).toFixed(0)}%, description ${(descSim * 100).toFixed(0)}%). Flagged for human review.`
      });
      break;
    }
  }

  // 2. Check scam/advance-fee keywords
  const scamPattern = /\b(bkash|nagad|rocket)\s*(send|advance|fee|money|taka|tk)\b|\bpay\s+first\b|\badvance\s+payment\b/i;
  if (scamPattern.test(String(description || ''))) {
    flags.push({
      flagType: 'suspicious_payment_request_pattern',
      severity: 'high',
      details: 'Description contains advance-payment / mobile-banking solicitation keywords. Flagged for moderator review.'
    });
  }

  // 3. Check sensitive PII leaked into public text
  const pii = privacyService.detectSensitiveInfo(description);
  if (pii.hasSensitiveData) {
    flags.push({
      flagType: 'sensitive_pii_detected',
      severity: 'low',
      details: `Potential sensitive information detected: ${pii.findings.map((f) => f.label).join(', ')}.`
    });
  }

  return flags;
}

/**
 * Suspicious chat message scanner (flags for human review only).
 */
function scanMessageForScamSignals(messageBody) {
  const body = String(messageBody || '');
  const patterns = [
    { regex: /\b(send|bkash|nagad|rocket).{0,25}(taka|tk|money|advance|fee|charge)\b/i, reason: 'Possible advance-fee solicitation detected' },
    { regex: /\b(otp|pin\s*code|verification\s*code|password)\b/i, reason: 'Possible credential/OTP phishing attempt' }
  ];
  for (const p of patterns) {
    if (p.regex.test(body)) {
      return { flagged: true, reason: p.reason };
    }
  }
  return { flagged: false, reason: null };
}

module.exports = {
  isExternalAiEnabled,
  assistReportExtraction,
  parseReportLocally,
  computeSemanticSimilarity,
  analyzeItemImageMetadata,
  checkDuplicateAndFraudSignals,
  scanMessageForScamSignals
};
