'use strict';

const textMatching = require('./ai/textMatchingService');

// Build local reverse dictionary map for typo-tolerant single-token concept matching
const TOKEN_TO_CONCEPT = new Map();
for (const [concept, variants] of Object.entries(textMatching.TRILINGUAL_CONCEPT_DICTIONARY || {})) {
  for (const v of variants) {
    const norm = textMatching.normalizeMultilingualText(v);
    if (norm && !norm.includes(' ')) {
      TOKEN_TO_CONCEPT.set(norm, concept);
    }
  }
}

/**
 * Lightweight Damerau-Levenshtein edit distance capped at maxDist for typo-tolerant search.
 */
function boundedEditDistance(a, b, maxDist = 2) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (s1 === s2) return 0;
  if (Math.abs(s1.length - s2.length) > maxDist) return maxDist + 1;
  if (s1.length < 3 || s2.length < 3) return maxDist + 1;

  const dp = Array.from({ length: s1.length + 1 }, () => new Array(s2.length + 1).fill(0));
  for (let i = 0; i <= s1.length; i++) dp[i][0] = i;
  for (let j = 0; j <= s2.length; j++) dp[0][j] = j;

  for (let i = 1; i <= s1.length; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= s2.length; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && s1[i - 1] === s2[j - 2] && s1[i - 2] === s2[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[s1.length][s2.length];
}

/**
 * Analyzes a user's Bengali, English, Banglish, or mixed search query.
 * Expands canonical trilingual concepts into searchable variants + extracted attributes.
 */
function analyzeSearchQuery(rawQuery) {
  const original = String(rawQuery || '').trim();
  const normalized = textMatching.normalizeMultilingualText(original);
  const extracted = textMatching.extractTokensAndConcepts(original);
  const tokens = extracted.tokens || [];
  const concepts = Array.from(extracted.concepts || []);
  const attributes = textMatching.extractStructuredAttributes(original);
  const isCaseId = /^LF-BD-\d{4}-\d{1,6}$/i.test(original);

  // Build compact expanded search terms (original tokens + trilingual synonyms for detected concepts)
  const termSet = new Set();
  for (const t of tokens) {
    if (t.length >= 2) termSet.add(t);
  }
  // Typo-tolerant concept lookup for single tokens that missed exact dictionary match
  for (const t of tokens) {
    if (t.length >= 4 && !TOKEN_TO_CONCEPT.has(t)) {
      for (const [dictWord, concept] of TOKEN_TO_CONCEPT.entries()) {
        if (dictWord.length >= 4 && boundedEditDistance(t, dictWord, 1) <= 1) {
          if (!concepts.includes(concept)) concepts.push(concept);
          break;
        }
      }
    }
  }

  for (const concept of concepts) {
    const variants = (textMatching.TRILINGUAL_CONCEPT_DICTIONARY && textMatching.TRILINGUAL_CONCEPT_DICTIONARY[concept]) || [];
    for (const v of variants) {
      const nv = textMatching.normalizeMultilingualText(v);
      if (nv.length >= 2) termSet.add(nv);
      if (termSet.size >= 24) break;
    }
    if (termSet.size >= 24) break;
  }

  return {
    original,
    normalized,
    tokens,
    concepts,
    attributes,
    isCaseId,
    expandedTerms: Array.from(termSet).slice(0, 24)
  };
}

/**
 * Computes an explainable relevance score (0–100) for a report candidate against an analyzed query.
 * Supports exact phrase, trilingual concept overlap (Bangla <-> English <-> Banglish),
 * brand/color/location matches, and typo-tolerant token matching.
 */
function scoreReportRelevance(report, queryInfo) {
  if (!queryInfo || !queryInfo.normalized) return 0;

  const title = textMatching.normalizeMultilingualText(report.item_name || '');
  const desc = textMatching.normalizeMultilingualText(report.description || '');
  const brand = textMatching.normalizeMultilingualText(report.brand || '');
  const model = textMatching.normalizeMultilingualText(report.model || '');
  const color = textMatching.normalizeMultilingualText(report.color || '');
  const cat = textMatching.normalizeMultilingualText(report.category_name || '');
  const loc = textMatching.normalizeMultilingualText(
    [report.approximate_location, report.upazila_name, report.district_name, report.division_name].filter(Boolean).join(' ')
  );
  const fullText = `${title} ${brand} ${model} ${color} ${cat} ${loc} ${desc}`;

  if (queryInfo.isCaseId && String(report.case_id || '').toUpperCase().startsWith(queryInfo.original.toUpperCase())) {
    return 100;
  }

  let score = 0;

  // 1. Direct phrase match in title or body
  if (title.includes(queryInfo.normalized)) score += 40;
  else if (fullText.includes(queryInfo.normalized)) score += 24;

  // 2. Trilingual concept overlap (e.g. "কালো মোবাইল" <-> "Black Samsung phone" <-> "kalo mobile")
  const repExtracted = textMatching.extractTokensAndConcepts(fullText);
  const reportConcepts = new Set(repExtracted.concepts || []);
  const reportTokens = repExtracted.tokens || [];
  const reportTokenSet = new Set(reportTokens);

  if (queryInfo.concepts.length > 0) {
    let conceptHits = 0;
    for (const c of queryInfo.concepts) {
      if (reportConcepts.has(c)) conceptHits += 1;
    }
    score += Math.round((conceptHits / queryInfo.concepts.length) * 45);
  }

  // 3. Token & typo-tolerant matching
  if (queryInfo.tokens.length > 0) {
    let tokenPoints = 0;
    for (const qt of queryInfo.tokens) {
      if (qt.length < 2) continue;
      if (title.includes(qt)) {
        tokenPoints += 1.0;
      } else if (brand.includes(qt) || model.includes(qt) || color.includes(qt)) {
        tokenPoints += 0.9;
      } else if (reportTokenSet.has(qt) || fullText.includes(qt)) {
        tokenPoints += 0.7;
      } else if (qt.length >= 4) {
        const maxDist = qt.length >= 7 ? 2 : 1;
        const fuzzyHit = reportTokens.some((rt) => Math.abs(rt.length - qt.length) <= maxDist && boundedEditDistance(qt, rt, maxDist) <= maxDist);
        if (fuzzyHit) tokenPoints += 0.88;
      }
    }
    score += Math.min(40, Math.round((tokenPoints / queryInfo.tokens.length) * 40));
  }

  // 4. Attribute bonus (brand & color exact alignment)
  if (queryInfo.attributes.brand && brand && brand.includes(String(queryInfo.attributes.brand).toLowerCase())) {
    score += 12;
  }
  if (queryInfo.attributes.color && color) {
    const colorConcepts = new Set((textMatching.extractTokensAndConcepts(color).concepts) || []);
    if (colorConcepts.has(`color_${String(queryInfo.attributes.color).toLowerCase()}`)) {
      score += 10;
    }
  }

  return Math.min(100, score);
}

module.exports = {
  analyzeSearchQuery,
  scoreReportRelevance,
  boundedEditDistance
};
