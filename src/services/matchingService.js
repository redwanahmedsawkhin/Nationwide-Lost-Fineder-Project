'use strict';

const crypto = require('crypto');
const db = require('../config/database');
const aiConfig = require('../config/ai');
const notificationService = require('./notificationService');
const savedItemService = require('./savedItemService');
const reportLifecycle = require('./reportLifecycleService');
const textMatching = require('./ai/textMatchingService');
const imageMatching = require('./ai/imageMatchingService');
const aiOrchestrator = require('./ai/aiMatchingOrchestrator');
const { jobQueue } = require('./ai/jobQueueService');

const DEFAULT_THRESHOLDS = {
  strong: 90,
  possible: 75,
  low: 50,
  notifyMin: 50
};

async function getMatchThresholds() {
  const out = { ...DEFAULT_THRESHOLDS };
  try {
    if (!db.getActiveClient()) return out;
    const [rows] = await db.query(
      "SELECT setting_key, setting_value FROM platform_settings WHERE setting_key IN ('match_threshold_strong','match_threshold_possible','match_threshold_low','match_notify_min_score')"
    );
    for (const r of rows) {
      const val = Number(r.setting_value);
      if (!Number.isFinite(val)) continue;
      if (r.setting_key === 'match_threshold_strong') out.strong = val;
      else if (r.setting_key === 'match_threshold_possible') out.possible = val;
      else if (r.setting_key === 'match_threshold_low') out.low = val;
      else if (r.setting_key === 'match_notify_min_score') out.notifyMin = val;
    }
  } catch (_) {
    // fallback to defaults
  }
  return out;
}

/**
 * Classifies a match score using configurable engineering thresholds
 * (initial heuristic bands — not calibrated statistical probabilities).
 */
function classifyMatchScore(score, thresholds = DEFAULT_THRESHOLDS) {
  const s = Number(score || 0);
  const t = { ...DEFAULT_THRESHOLDS, ...(thresholds || {}) };
  if (s >= t.strong) {
    return { key: 'strong_match', label: 'Strong Match', shouldNotify: s >= t.notifyMin };
  }
  if (s >= t.possible) {
    return { key: 'possible_match', label: 'Possible Match', shouldNotify: s >= t.notifyMin };
  }
  if (s >= t.low) {
    return { key: 'low_confidence', label: 'Low-Confidence Suggestion', shouldNotify: s >= t.notifyMin };
  }
  return { key: 'below_threshold', label: 'Below Threshold', shouldNotify: false };
}

function computeMatchPairHash(lost, found, classificationKey) {
  const sig = [
    lost.id, lost.item_name, lost.brand, lost.model, lost.color, lost.description, lost.approximate_location, lost.lost_date,
    found.id, found.item_name, found.brand, found.model, found.color, found.description, found.approximate_location, found.found_date,
    classificationKey
  ].map((v) => String(v || '')).join('|');
  return crypto.createHash('sha256').update(sig).digest('hex');
}

const DEFAULT_WEIGHTS = {
  category: 15,
  item_name: 10,
  brand: 10,
  model: 10,
  color: 5,
  description: 15,
  location: 15,
  date_time: 10,
  unique_characteristics: 10
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'near', 'from', 'that', 'this', 'was', 'were',
  'have', 'has', 'lost', 'found', 'item', 'very', 'some', 'into', 'onto', 'area',
  'road', 'side', 'inside', 'outside', 'around', 'my', 'our', 'his', 'her', 'its'
]);

const COLOR_SYNONYMS = {
  black: ['black', 'matte black', 'jet black', 'charcoal', 'dark', 'কালো'],
  white: ['white', 'pearl', 'ivory', 'cream', 'সাদা'],
  blue: ['blue', 'navy', 'sky blue', 'cobalt', 'নীল'],
  red: ['red', 'maroon', 'crimson', 'burgundy', 'লাল'],
  green: ['green', 'olive', 'emerald', 'mint', 'সবুজ'],
  silver: ['silver', 'grey', 'gray', 'metallic', 'graphite', 'রুপালি'],
  gold: ['gold', 'golden', 'rose gold', 'champagne', 'সোনালি'],
  brown: ['brown', 'tan', 'leather brown', 'coffee', 'chocolate', 'বাদামি'],
  pink: ['pink', 'rose', 'magenta', 'গোলাপি'],
  yellow: ['yellow', 'amber', 'mustard', 'হলুদ'],
  purple: ['purple', 'violet', 'lavender', 'বেগুনি']
};

function normalizeText(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(str) {
  const norm = normalizeText(str);
  if (!norm) return [];
  return norm.split(' ').filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function stringSimilarity(a, b) {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return null;
  if (na === nb) return 1.0;
  if (na.includes(nb) || nb.includes(na)) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    return Math.max(0.78, ratio);
  }
  const tokensA = new Set(tokenize(na));
  const tokensB = new Set(tokenize(nb));
  let jaccard = 0;
  if (tokensA.size > 0 && tokensB.size > 0) {
    let inter = 0;
    for (const t of tokensA) {
      if (tokensB.has(t)) inter++;
    }
    const union = new Set([...tokensA, ...tokensB]).size;
    jaccard = union > 0 ? inter / union : 0;
  }
  const maxLen = Math.max(na.length, nb.length);
  const levSim = maxLen > 0 ? 1 - levenshtein(na, nb) / maxLen : 0;
  return Math.max(0, Math.min(1, jaccard * 0.65 + levSim * 0.35));
}

function tokenOverlapSimilarity(a, b) {
  const tokensA = new Set(tokenize(a));
  const tokensB = new Set(tokenize(b));
  if (tokensA.size === 0 || tokensB.size === 0) return null;
  let matches = 0;
  for (const ta of tokensA) {
    if (tokensB.has(ta)) {
      matches += 1;
    } else {
      for (const tb of tokensB) {
        if (ta.length >= 4 && tb.length >= 4 && (ta.startsWith(tb.slice(0, 4)) || tb.startsWith(ta.slice(0, 4)))) {
          matches += 0.5;
          break;
        }
      }
    }
  }
  const denom = Math.sqrt(tokensA.size * tokensB.size);
  return Math.min(1, denom > 0 ? matches / denom : 0);
}

function canonicalColor(colorStr) {
  const norm = normalizeText(colorStr);
  if (!norm) return null;
  for (const [base, synonyms] of Object.entries(COLOR_SYNONYMS)) {
    if (synonyms.some((s) => norm === s || norm.includes(s))) {
      return base;
    }
  }
  return norm;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some((v) => v === null || v === undefined || Number.isNaN(Number(v)))) {
    return null;
  }
  const R = 6371;
  const toRad = (d) => (Number(d) * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function computeLocationSimilarity(lost, found) {
  let geoScore = 0;
  let detail = 'Different divisions';

  if (lost.upazila_id && found.upazila_id && Number(lost.upazila_id) === Number(found.upazila_id)) {
    geoScore = 0.92;
    detail = 'Same Upazila/Thana';
    if (lost.local_area_id && found.local_area_id && Number(lost.local_area_id) === Number(found.local_area_id)) {
      geoScore = 1.0;
      detail = 'Same Local Area';
    }
  } else if (lost.district_id && found.district_id && Number(lost.district_id) === Number(found.district_id)) {
    geoScore = 0.72;
    detail = 'Same District';
  } else if (lost.division_id && found.division_id && Number(lost.division_id) === Number(found.division_id)) {
    geoScore = 0.35;
    detail = 'Same Division';
  }

  // Approximate location text bonus
  const locTextSim = tokenOverlapSimilarity(lost.approximate_location, found.approximate_location);
  if (locTextSim !== null && locTextSim > 0.4) {
    geoScore = Math.min(1.0, Math.max(geoScore, 0.55 + locTextSim * 0.45));
    detail = `${detail} (similar landmark)`;
  }

  // Coordinate proximity when valid coordinates exist
  const distKm = haversineKm(lost.latitude, lost.longitude, found.latitude, found.longitude);
  if (distKm !== null) {
    let coordScore = 0;
    if (distKm <= 1) coordScore = 1.0;
    else if (distKm <= 5) coordScore = 0.9;
    else if (distKm <= 15) coordScore = 0.75;
    else if (distKm <= 40) coordScore = 0.5;
    else if (distKm <= 100) coordScore = 0.25;
    else coordScore = 0.05;
    geoScore = Math.max(geoScore, geoScore * 0.5 + coordScore * 0.5);
    detail = `${detail} (~${distKm.toFixed(1)} km apart)`;
  }

  return { score: Number(geoScore.toFixed(4)), detail };
}

function computeDateTimeSimilarity(lostDateStr, lostTime, foundDateStr, foundTime) {
  if (!lostDateStr || !foundDateStr) return { score: null, conflict: false, detail: 'Missing date' };
  const lostDate = new Date(`${String(lostDateStr).slice(0, 10)}T00:00:00Z`);
  const foundDate = new Date(`${String(foundDateStr).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(lostDate.getTime()) || Number.isNaN(foundDate.getTime())) {
    return { score: null, conflict: false, detail: 'Invalid date' };
  }

  const diffDays = (foundDate.getTime() - lostDate.getTime()) / (1000 * 60 * 60 * 24);

  // Found significantly BEFORE lost is a strong temporal conflict (allow 1 day timezone/memory tolerance)
  if (diffDays < -2) {
    return { score: 0, conflict: true, detail: `Found ${Math.abs(Math.round(diffDays))} days before reported loss` };
  }
  if (diffDays >= -2 && diffDays < 0) {
    return { score: 0.45, conflict: false, detail: 'Within 1–2 days (possible date approximation)' };
  }
  if (diffDays === 0) {
    let bonus = 0.9;
    if (lostTime && foundTime) {
      const lt = normalizeText(lostTime);
      const ft = normalizeText(foundTime);
      bonus = lt === ft ? 1.0 : 0.92;
    }
    return { score: bonus, conflict: false, detail: 'Same day' };
  }
  if (diffDays <= 1) return { score: 0.92, conflict: false, detail: 'Found within 1 day of loss' };
  if (diffDays <= 3) return { score: 0.82, conflict: false, detail: `Found ${Math.round(diffDays)} days after loss` };
  if (diffDays <= 7) return { score: 0.68, conflict: false, detail: `Found ${Math.round(diffDays)} days after loss` };
  if (diffDays <= 14) return { score: 0.50, conflict: false, detail: `Found ${Math.round(diffDays)} days after loss` };
  if (diffDays <= 30) return { score: 0.30, conflict: false, detail: `Found ${Math.round(diffDays)} days after loss` };
  return { score: 0.12, conflict: false, detail: `Found ${Math.round(diffDays)} days after loss` };
}

/**
 * Pure deterministic 9-attribute weighted matching calculation.
 * Returns score (0..100), breakdown, matched, missing, and conflicting attributes.
 */
function calculateMatch(lost, found, customWeights = null) {
  const weights = { ...DEFAULT_WEIGHTS, ...(customWeights || {}) };
  const breakdown = {};
  const matchedAttributes = [];
  const missingAttributes = [];
  const conflictingAttributes = [];

  // 1. Category (15%)
  const sameCategory = Number(lost.category_id) === Number(found.category_id);
  const catSim = sameCategory ? 1.0 : 0.0;
  breakdown.category = { weight: weights.category, similarity: catSim, points: Number((catSim * weights.category).toFixed(2)) };
  if (sameCategory) matchedAttributes.push('Category');
  else conflictingAttributes.push('Category (different item categories)');

  // 2. Item Name (10%)
  const nameSim = stringSimilarity(lost.item_name, found.item_name);
  if (nameSim === null) {
    breakdown.item_name = { weight: weights.item_name, similarity: null, points: 0 };
    missingAttributes.push('Item Name');
  } else {
    breakdown.item_name = { weight: weights.item_name, similarity: Number(nameSim.toFixed(3)), points: Number((nameSim * weights.item_name).toFixed(2)) };
    if (nameSim >= 0.55) matchedAttributes.push('Item Name');
    else if (nameSim < 0.2) conflictingAttributes.push('Item Name');
  }

  // 3. Brand (10%)
  const brandSim = stringSimilarity(lost.brand, found.brand);
  if (brandSim === null) {
    breakdown.brand = { weight: weights.brand, similarity: null, points: 0 };
    missingAttributes.push('Brand');
  } else {
    breakdown.brand = { weight: weights.brand, similarity: Number(brandSim.toFixed(3)), points: Number((brandSim * weights.brand).toFixed(2)) };
    if (brandSim >= 0.75) matchedAttributes.push('Brand');
    else if (brandSim < 0.35) conflictingAttributes.push(`Brand (${lost.brand} vs ${found.brand})`);
  }

  // 4. Model (10%)
  const modelSim = stringSimilarity(lost.model, found.model);
  if (modelSim === null) {
    breakdown.model = { weight: weights.model, similarity: null, points: 0 };
    missingAttributes.push('Model');
  } else {
    breakdown.model = { weight: weights.model, similarity: Number(modelSim.toFixed(3)), points: Number((modelSim * weights.model).toFixed(2)) };
    if (modelSim >= 0.65) matchedAttributes.push('Model');
    else if (modelSim < 0.25) conflictingAttributes.push(`Model (${lost.model} vs ${found.model})`);
  }

  // 5. Color (5%)
  const c1 = canonicalColor(lost.color);
  const c2 = canonicalColor(found.color);
  if (!c1 || !c2) {
    breakdown.color = { weight: weights.color, similarity: null, points: 0 };
    missingAttributes.push('Color');
  } else {
    const colorSim = c1 === c2 ? 1.0 : (stringSimilarity(c1, c2) >= 0.7 ? 0.75 : 0.0);
    breakdown.color = { weight: weights.color, similarity: colorSim, points: Number((colorSim * weights.color).toFixed(2)) };
    if (colorSim >= 0.75) matchedAttributes.push('Color');
    else conflictingAttributes.push(`Color (${lost.color} vs ${found.color})`);
  }

  // 6. Description (15%)
  const descSim = tokenOverlapSimilarity(lost.description, found.description);
  if (descSim === null) {
    breakdown.description = { weight: weights.description, similarity: null, points: 0 };
    missingAttributes.push('Description');
  } else {
    breakdown.description = { weight: weights.description, similarity: Number(descSim.toFixed(3)), points: Number((descSim * weights.description).toFixed(2)) };
    if (descSim >= 0.25) matchedAttributes.push('Description');
  }

  // 7. Location Proximity (15%)
  const loc = computeLocationSimilarity(lost, found);
  breakdown.location = { weight: weights.location, similarity: loc.score, points: Number((loc.score * weights.location).toFixed(2)), detail: loc.detail };
  if (loc.score >= 0.65) matchedAttributes.push(`Location (${loc.detail})`);
  else if (loc.score <= 0.1) conflictingAttributes.push('Location (far apart / different division)');

  // 8. Date and Time (10%)
  const dt = computeDateTimeSimilarity(lost.lost_date, lost.lost_time, found.found_date, found.found_time);
  if (dt.score === null) {
    breakdown.date_time = { weight: weights.date_time, similarity: null, points: 0, detail: dt.detail };
    missingAttributes.push('Date & Time');
  } else {
    breakdown.date_time = { weight: weights.date_time, similarity: dt.score, points: Number((dt.score * weights.date_time).toFixed(2)), detail: dt.detail };
    if (dt.conflict) conflictingAttributes.push(`Date (${dt.detail})`);
    else if (dt.score >= 0.6) matchedAttributes.push(`Date & Time (${dt.detail})`);
  }

  // 9. Unique Characteristics (10%)
  // Compare lost unique_characteristics against found public description + unique_characteristics
  const foundTextForUnique = [found.unique_characteristics, found.description].filter(Boolean).join(' ');
  const uniqSim = lost.unique_characteristics && foundTextForUnique
    ? tokenOverlapSimilarity(lost.unique_characteristics, foundTextForUnique)
    : null;
  if (uniqSim === null) {
    breakdown.unique_characteristics = { weight: weights.unique_characteristics, similarity: null, points: 0 };
    missingAttributes.push('Unique Characteristics');
  } else {
    breakdown.unique_characteristics = { weight: weights.unique_characteristics, similarity: Number(uniqSim.toFixed(3)), points: Number((uniqSim * weights.unique_characteristics).toFixed(2)) };
    if (uniqSim >= 0.25) matchedAttributes.push('Unique Characteristics');
  }

  // Compute total score normalized over available attributes with mild damping for missing fields
  let earnedPoints = 0;
  let availableWeight = 0;
  let totalWeight = 0;
  for (const key of Object.keys(weights)) {
    const w = weights[key];
    totalWeight += w;
    if (breakdown[key] && breakdown[key].similarity !== null) {
      earnedPoints += breakdown[key].points;
      availableWeight += w;
    }
  }

  // If optional attributes are missing, normalize partially (70% raw + 30% normalized) so complete reports score fairly without inflating sparse reports
  const rawPct = totalWeight > 0 ? (earnedPoints / totalWeight) * 100 : 0;
  const normPct = availableWeight > 0 ? (earnedPoints / availableWeight) * 100 : 0;
  let finalScore = availableWeight > 0 ? rawPct * 0.65 + normPct * 0.35 : 0;

  // Apply explicit conflict penalties
  if (!sameCategory) finalScore = Math.min(finalScore, 20);
  if (dt.conflict) finalScore = Math.max(0, finalScore - 20);
  if (brandSim !== null && brandSim < 0.25 && sameCategory) finalScore = Math.max(0, finalScore - 10);

  finalScore = Number(Math.max(0, Math.min(100, finalScore)).toFixed(2));

  return {
    matchScore: finalScore,
    attributeScores: breakdown,
    matchedAttributes,
    missingAttributes,
    conflictingAttributes
  };
}

async function getConfiguredWeights() {
  try {
    const row = await db.queryOne("SELECT setting_value FROM platform_settings WHERE setting_key = 'matching_weights'");
    if (row && row.setting_value) {
      const parsed = JSON.parse(row.setting_value);
      return { ...DEFAULT_WEIGHTS, ...parsed };
    }
  } catch (_) {
    // fallback to defaults
  }
  return { ...DEFAULT_WEIGHTS };
}

/**
 * Evaluates and persists matches for a given Lost or Found report.
 * Uses bounded candidate selection (date-window + same-district priority + maxCandidates cap)
 * and batch-preloaded existing matches to prevent O(N) full-table scans and N+1 lookups (BUG-07),
 * while preserving the exact 9-attribute scoring model.
 */
async function evaluateMatchesForReport(
  reportType,
  reportId,
  { notify = true, minScore = 40, maxCandidates = 200, windowDays = 180, includeVisual = true } = {}
) {
  const weights = await getConfiguredWeights();
  const cfg = await aiConfig.getEffectiveAiConfig();
  const useLocalAi = Boolean(cfg.localAiEnabled);
  const activeStatuses = "('published','matched','under_verification')";
  const safeLimit = Math.max(10, Math.min(500, parseInt(maxCandidates, 10) || 200));
  const safeWindowDays = Math.max(7, Math.min(730, parseInt(windowDays, 10) || 180));
  const createdOrUpdated = [];

  const computeDateBounds = (rawDate) => {
    if (!rawDate) return null;
    const base = new Date(`${String(rawDate).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(base.getTime())) return null;
    const minD = new Date(base.getTime() - safeWindowDays * 86400000).toISOString().slice(0, 10);
    const maxD = new Date(base.getTime() + safeWindowDays * 86400000).toISOString().slice(0, 10);
    return { minD, maxD };
  };

  // Batch-load cached AI artifacts (text embeddings, pHashes, image embeddings) for a set of reports (zero N+1)
  const preloadAiMaps = async (rType, reportIds) => {
    const textVecMap = new Map();
    const hashMap = new Map();
    const imgVecMap = new Map();
    if (!useLocalAi || !reportIds || reportIds.length === 0) {
      return { textVecMap, hashMap, imgVecMap };
    }
    const ph = reportIds.map(() => '?').join(',');
    const [embRows] = await db.query(
      `SELECT report_id, embedding_type, vector_json
       FROM report_ai_embeddings
       WHERE report_type = ? AND report_id IN (${ph})`,
      [rType, ...reportIds]
    );
    for (const row of embRows) {
      const rid = Number(row.report_id);
      let vec = null;
      try { vec = JSON.parse(row.vector_json); } catch (_) { vec = null; }
      if (!vec) continue;
      if (row.embedding_type === 'text') {
        textVecMap.set(rid, vec);
      } else if (row.embedding_type === 'image') {
        if (!imgVecMap.has(rid)) imgVecMap.set(rid, []);
        imgVecMap.get(rid).push({ vector_json: vec });
      }
    }

    const [hRows] = await db.query(
      `SELECT rih.report_id, rih.phash_hex, rih.file_sha256
       FROM report_image_hashes rih
       JOIN item_images ii ON rih.item_image_id = ii.id
       WHERE rih.report_type = ? AND rih.report_id IN (${ph}) AND ii.storage_zone = 'public' AND ii.is_sensitive = 0`,
      [rType, ...reportIds]
    );
    for (const row of hRows) {
      const rid = Number(row.report_id);
      if (!hashMap.has(rid)) hashMap.set(rid, []);
      hashMap.get(rid).push(row);
    }
    return { textVecMap, hashMap, imgVecMap };
  };

  const scorePair = async (lost, found, lostMaps, foundMaps) => {
    const baseResult = calculateMatch(lost, found, weights);
    if (!useLocalAi) {
      return aiOrchestrator.calculateUnifiedMatch(baseResult, { lost, found, localAiEnabled: false });
    }

    const lostText = textMatching.buildPublicReportText(lost);
    const foundText = textMatching.buildPublicReportText(found);
    const lostVec = lostMaps.textVecMap.get(Number(lost.id)) || null;
    const foundVec = foundMaps.textVecMap.get(Number(found.id)) || null;

    const textSim = await textMatching.computeTextSimilarity(lostText, foundText, {
      vectorA: lostVec,
      vectorB: foundVec,
      computeEmbeddingsIfMissing: false
    });

    let visualComp = null;
    if (includeVisual && cfg.imageSimilarityEnabled) {
      const lHashes = lostMaps.hashMap.get(Number(lost.id)) || [];
      const fHashes = foundMaps.hashMap.get(Number(found.id)) || [];
      const lImgs = lostMaps.imgVecMap.get(Number(lost.id)) || [];
      const fImgs = foundMaps.imgVecMap.get(Number(found.id)) || [];
      if ((lHashes.length > 0 && fHashes.length > 0) || (lImgs.length > 0 && fImgs.length > 0)) {
        visualComp = await imageMatching.compareReportImages(lost.id, found.id, {
          lostHashes: lHashes,
          foundHashes: fHashes,
          lostEmbeddings: lImgs,
          foundEmbeddings: fImgs
        });
      }
    }

    return aiOrchestrator.calculateUnifiedMatch(baseResult, {
      lost,
      found,
      textSim,
      visualComp,
      localAiEnabled: true
    });
  };

  if (reportType === 'lost') {
    const lost = await db.queryOne(
      `SELECT lr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics
       FROM lost_reports lr
       JOIN items i ON lr.item_id = i.id
       WHERE lr.id = ? AND lr.deleted_at IS NULL`,
      [reportId]
    );
    if (!lost || !['published', 'matched', 'under_verification'].includes(lost.report_status)) {
      return [];
    }

    // Index subject report text embedding & public pHashes quickly when local AI is enabled
    if (useLocalAi) {
      await aiOrchestrator.indexReportAiArtifacts('lost', lost.id, {
        includeVisualEmbeddings: false,
        includeOcr: false
      }).catch(() => {});
    }

    const bounds = computeDateBounds(lost.lost_date);
    const candParams = [lost.category_id, lost.user_id];
    let dateFilterSql = '';
    if (bounds) {
      dateFilterSql = 'AND fr.found_date BETWEEN ? AND ?';
      candParams.push(bounds.minD, bounds.maxD);
    }
    candParams.push(lost.district_id, lost.division_id);

    const [candidates] = await db.query(
      `SELECT fr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics
       FROM found_reports fr
       JOIN items i ON fr.item_id = i.id
       WHERE fr.deleted_at IS NULL
         AND fr.report_status IN ${activeStatuses}
         AND i.category_id = ?
         AND fr.user_id <> ?
         ${dateFilterSql}
       ORDER BY (CASE WHEN fr.district_id = ? THEN 0 WHEN fr.division_id = ? THEN 1 ELSE 2 END) ASC,
                fr.found_date DESC, fr.id DESC
       LIMIT ${safeLimit}`,
      candParams
    );

    if (candidates.length === 0) return [];

    // Batch-preload existing matches + cached AI vectors/hashes in parallel (eliminates N+1)
    const [existingRowsRes, lostMaps, foundMaps, thresholds] = await Promise.all([
      db.query('SELECT id, found_report_id, match_score, notified_at, notified_score, last_notified_hash FROM matches WHERE lost_report_id = ?', [lost.id]),
      preloadAiMaps('lost', [Number(lost.id)]),
      preloadAiMaps('found', candidates.map((c) => Number(c.id))),
      getMatchThresholds()
    ]);
    const existingByFound = new Map(existingRowsRes[0].map((r) => [Number(r.found_report_id), r]));

    for (const found of candidates) {
      const result = await scorePair(lost, found, lostMaps, foundMaps);
      if (result.matchScore >= minScore) {
        const saved = await upsertMatchRecord(lost, found, result, notify, existingByFound.get(Number(found.id)) || null, thresholds);
        createdOrUpdated.push(saved);
      }
    }
  } else if (reportType === 'found') {
    const found = await db.queryOne(
      `SELECT fr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics
       FROM found_reports fr
       JOIN items i ON fr.item_id = i.id
       WHERE fr.id = ? AND fr.deleted_at IS NULL`,
      [reportId]
    );
    if (!found || !['published', 'matched', 'under_verification'].includes(found.report_status)) {
      return [];
    }

    if (useLocalAi) {
      await aiOrchestrator.indexReportAiArtifacts('found', found.id, {
        includeVisualEmbeddings: false,
        includeOcr: false
      }).catch(() => {});
    }

    const bounds = computeDateBounds(found.found_date);
    const candParams = [found.category_id, found.user_id];
    let dateFilterSql = '';
    if (bounds) {
      dateFilterSql = 'AND lr.lost_date BETWEEN ? AND ?';
      candParams.push(bounds.minD, bounds.maxD);
    }
    candParams.push(found.district_id, found.division_id);

    const [candidates] = await db.query(
      `SELECT lr.*, i.category_id, i.item_name, i.brand, i.model, i.color, i.description, i.unique_characteristics
       FROM lost_reports lr
       JOIN items i ON lr.item_id = i.id
       WHERE lr.deleted_at IS NULL
         AND lr.report_status IN ${activeStatuses}
         AND i.category_id = ?
         AND lr.user_id <> ?
         ${dateFilterSql}
       ORDER BY (CASE WHEN lr.district_id = ? THEN 0 WHEN lr.division_id = ? THEN 1 ELSE 2 END) ASC,
                lr.lost_date DESC, lr.id DESC
       LIMIT ${safeLimit}`,
      candParams
    );

    if (candidates.length === 0) return [];

    const [existingRowsRes, foundMaps, lostMaps, thresholds] = await Promise.all([
      db.query('SELECT id, lost_report_id, match_score, notified_at, notified_score, last_notified_hash FROM matches WHERE found_report_id = ?', [found.id]),
      preloadAiMaps('found', [Number(found.id)]),
      preloadAiMaps('lost', candidates.map((c) => Number(c.id))),
      getMatchThresholds()
    ]);
    const existingByLost = new Map(existingRowsRes[0].map((r) => [Number(r.lost_report_id), r]));

    for (const lost of candidates) {
      const result = await scorePair(lost, found, lostMaps, foundMaps);
      if (result.matchScore >= minScore) {
        const saved = await upsertMatchRecord(lost, found, result, notify, existingByLost.get(Number(lost.id)) || null, thresholds);
        createdOrUpdated.push(saved);
      }
    }
  }

  return createdOrUpdated;
}

async function upsertMatchRecord(lost, found, result, notify, preloadedExisting = undefined, preloadedThresholds = null) {
  const thresholds = preloadedThresholds || (await getMatchThresholds());
  const classification = classifyMatchScore(result.matchScore, thresholds);
  const pairHash = computeMatchPairHash(lost, found, classification.key);

  const existing =
    preloadedExisting !== undefined
      ? preloadedExisting
      : await db.queryOne(
          'SELECT id, match_score, notified_at, notified_score, last_notified_hash FROM matches WHERE lost_report_id = ? AND found_report_id = ?',
          [lost.id, found.id]
        );

  let matchId;
  let isNew = false;

  if (existing) {
    matchId = existing.id;
    await db.execute(
      `UPDATE matches
       SET match_score = ?, match_classification = ?, semantic_score = ?, visual_score = ?,
           attribute_scores_json = ?, matched_attributes_json = ?,
           missing_attributes_json = ?, conflicting_attributes_json = ?,
           explanation_text = ?, matching_engine_mode = ?, updated_at = NOW()
       WHERE id = ?`,
      [
        result.matchScore,
        classification.key,
        result.semanticScore ?? null,
        result.visualScore ?? null,
        JSON.stringify(result.attributeScores),
        JSON.stringify(result.matchedAttributes),
        JSON.stringify(result.missingAttributes),
        JSON.stringify(result.conflictingAttributes),
        result.explanationText || null,
        result.matchingEngineMode || 'deterministic',
        matchId
      ]
    );
  } else {
    isNew = true;
    const res = await db.execute(
      `INSERT INTO matches (
         lost_report_id, found_report_id, match_score, match_classification, semantic_score, visual_score,
         attribute_scores_json, matched_attributes_json, missing_attributes_json,
         conflicting_attributes_json, explanation_text, matching_engine_mode, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'suggested')`,
      [
        lost.id,
        found.id,
        result.matchScore,
        classification.key,
        result.semanticScore ?? null,
        result.visualScore ?? null,
        JSON.stringify(result.attributeScores),
        JSON.stringify(result.matchedAttributes),
        JSON.stringify(result.missingAttributes),
        JSON.stringify(result.conflictingAttributes),
        result.explanationText || null,
        result.matchingEngineMode || 'deterministic'
      ]
    );
    matchId = res.insertId;

    // Transition published -> matched if score is strong/possible (>= 60%)
    if (result.matchScore >= 60) {
      await db.execute(
        "UPDATE lost_reports SET report_status = 'matched' WHERE id = ? AND report_status = 'published'",
        [lost.id]
      );
      await db.execute(
        "UPDATE found_reports SET report_status = 'matched' WHERE id = ? AND report_status = 'published'",
        [found.id]
      );
    }
  }

  // Deduplicated Automatic Notifications:
  // Notify BOTH Lost & Found owners ONLY if score >= notifyMin (default 50)
  // AND (never notified yet OR report content/classification hash actually changed).
  const alreadyNotifiedUnchanged = Boolean(existing && existing.notified_at && existing.last_notified_hash === pairHash);
  let notificationsSent = false;

  if (notify && classification.shouldNotify && !alreadyNotifiedUnchanged) {
    const reasonsSummary = (result.matchedAttributes || []).slice(0, 4).join(', ') || 'public report details';
    const rounded = Math.round(result.matchScore);

    await notificationService.createNotification({
      userId: lost.user_id,
      type: 'possible_match',
      title: `${classification.label} (${rounded}%) — ${found.case_id}`,
      message: `A Found Report (${found.case_id}) is a ${classification.label.toLowerCase()} (${rounded}%) for your Lost Report (${lost.case_id}). Matched signals: ${reasonsSummary}. Match scores are assistive suggestions and require ownership verification.`,
      linkUrl: `/matches/${matchId}`,
      metadata: {
        matchId,
        score: result.matchScore,
        classification: classification.key,
        lostCaseId: lost.case_id,
        foundCaseId: found.case_id
      }
    });

    await notificationService.createNotification({
      userId: found.user_id,
      type: 'possible_match',
      title: `${classification.label} (${rounded}%) — ${lost.case_id}`,
      message: `A Lost Report (${lost.case_id}) is a ${classification.label.toLowerCase()} (${rounded}%) for your Found Report (${found.case_id}). Matched signals: ${reasonsSummary}.`,
      linkUrl: `/matches/${matchId}`,
      metadata: {
        matchId,
        score: result.matchScore,
        classification: classification.key,
        lostCaseId: lost.case_id,
        foundCaseId: found.case_id
      }
    });

    // Notify watchlist users who saved either report (excluding the two owners who were already notified)
    savedItemService.notifyWatchlistOnMatch({
      lostReportId: lost.id,
      foundReportId: found.id,
      lostOwnerId: lost.user_id,
      foundOwnerId: found.user_id,
      lostCaseId: lost.case_id,
      foundCaseId: found.case_id,
      matchScore: result.matchScore
    }).catch(() => {});

    reportLifecycle.recordReportEvent({
      reportType: 'lost',
      reportId: lost.id,
      eventType: 'match_detected',
      title: `${classification.label} detected (${rounded}%)`,
      description: `Matched against Found Report ${found.case_id}.`,
      visibility: 'owner_admin'
    }).catch(() => {});
    reportLifecycle.recordReportEvent({
      reportType: 'found',
      reportId: found.id,
      eventType: 'match_detected',
      title: `${classification.label} detected (${rounded}%)`,
      description: `Matched against Lost Report ${lost.case_id}.`,
      visibility: 'owner_admin'
    }).catch(() => {});

    await db.execute(
      'UPDATE matches SET notified_at = NOW(), notified_score = ?, last_notified_hash = ? WHERE id = ?',
      [result.matchScore, pairHash, matchId]
    );
    notificationsSent = true;
  }

  return { id: matchId, isNew, classification: classification.key, classificationLabel: classification.label, notificationsSent, ...result };
}

/**
 * Reprocesses bounded active Lost Reports against Found Reports safely (for Admin AI reprocessing).
 * Duplicate notifications for unchanged report pairs are automatically prevented.
 */
async function reprocessAllActiveMatches({ limit = 80, notify = true } = {}) {
  const safeLimit = Math.max(1, Math.min(200, parseInt(limit, 10) || 80));
  const [lostRows] = await db.query(
    `SELECT id FROM lost_reports
     WHERE deleted_at IS NULL AND report_status IN ('published','matched','under_verification')
     ORDER BY id DESC LIMIT ${safeLimit}`
  );
  let evaluatedReports = 0;
  let matchesTouched = 0;
  let newNotifications = 0;
  for (const r of lostRows) {
    const res = await evaluateMatchesForReport('lost', r.id, { notify });
    evaluatedReports += 1;
    matchesTouched += res.length;
    newNotifications += res.filter((m) => m.notificationsSent).length;
  }
  return { evaluatedReports, matchesTouched, newNotifications };
}

/**
 * Enqueues a non-blocking deduplicated local AI job (visual embeddings / OCR / match refresh).
 */
async function enqueueReportAiProcessing(reportType, reportId, { notify = false } = {}) {
  const jobKey = `process_report:${reportType}:${reportId}`;
  return jobQueue.enqueue({
    jobKey,
    jobType: 'process_report',
    reportType,
    reportId,
    payload: { notify }
  });
}

const exported = {
  DEFAULT_WEIGHTS,
  DEFAULT_THRESHOLDS,
  getMatchThresholds,
  classifyMatchScore,
  calculateMatch,
  evaluateMatchesForReport,
  reprocessAllActiveMatches,
  enqueueReportAiProcessing,
  stringSimilarity,
  tokenOverlapSimilarity,
  haversineKm
};

aiOrchestrator.registerQueueHandlers(exported);

module.exports = exported;
