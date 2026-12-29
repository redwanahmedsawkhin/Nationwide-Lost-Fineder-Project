'use strict';

const fs = require('fs');
const path = require('path');
let sharp = null;
try {
  sharp = require('sharp');
} catch (_) {
  sharp = null;
}
const aiConfig = require('../../config/ai');
const privacyService = require('../privacyService');
const modelManager = require('./modelManager');
const imageHashService = require('./imageHashService');

const SENSITIVE_FILENAME_PATTERN = /(?:^|[\s._-])(nid|national[_-]?id|passport|license|licence|voter|birth|smart[_-]?card|driving|receipt|invoice|evidence|bank|credit|debit)(?:$|[\s._-])/i;

/**
 * Redacts detected sensitive PII (BD phone numbers, emails, 10–17 digit NID/IMEI) from OCR output
 * so extracted text never leaks sensitive personal document numbers.
 */
function sanitizeOcrText(rawText) {
  let text = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!text) {
    return { text: '', redactedCount: 0, piiWarnings: [] };
  }

  const pii = privacyService.detectSensitiveInfo(text);
  let redactedCount = 0;

  // Redact BD phone numbers
  text = text.replace(/(?:\+?880|0)1[3-9]\d{8}\b/g, () => {
    redactedCount += 1;
    return '[REDACTED_PHONE]';
  });
  // Redact email addresses
  text = text.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, () => {
    redactedCount += 1;
    return '[REDACTED_EMAIL]';
  });
  // Redact long numeric identifiers (10-17 digits: NID, IMEI, card numbers)
  text = text.replace(/\b\d{10,17}\b/g, () => {
    redactedCount += 1;
    return '[REDACTED_ID_NUMBER]';
  });

  // Collapse excessive whitespace and cap stored length
  text = text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1500);

  return {
    text,
    redactedCount,
    piiWarnings: pii.findings || []
  };
}

/**
 * Checks whether local Tesseract traineddata exists inside approved `storage/ai-models/<ocrLangPath>/`.
 * Never fetches language data over the internet at runtime.
 */
function resolveInstalledOcrLanguages(cfg) {
  let resolved;
  try {
    resolved = aiConfig.resolveSafeModelPath(cfg.ocrLangPath);
  } catch (_) {
    return { langPath: null, languages: [] };
  }

  if (!fs.existsSync(resolved.absolutePath)) {
    return { langPath: resolved.absolutePath, languages: [] };
  }

  const hasLang = (code) =>
    fs.existsSync(path.join(resolved.absolutePath, `${code}.traineddata`)) ||
    fs.existsSync(path.join(resolved.absolutePath, `${code}.traineddata.gz`));

  const languages = [];
  if (hasLang('eng')) languages.push('eng');
  if (cfg.ocrAllowBengali && hasLang('ben')) languages.push('ben');

  return { langPath: resolved.absolutePath, languages };
}

/**
 * Checks if an image is eligible for optional OCR.
 * Strictly blocks private storage, sensitive-flagged images, and ID/document-like filenames.
 */
function isEligibleForOcr(imageRow) {
  if (!imageHashService.isEligiblePublicImage(imageRow)) {
    return { eligible: false, reason: 'excluded_private_or_sensitive' };
  }
  if (SENSITIVE_FILENAME_PATTERN.test(String(imageRow.original_name || ''))) {
    return { eligible: false, reason: 'excluded_sensitive_document_filename' };
  }
  return { eligible: true, reason: null };
}

/**
 * Extracts text from a local non-sensitive public image using local Tesseract.js + local traineddata.
 * Strictly optional: never blocks report creation and never runs when disabled or langdata missing.
 */
async function extractTextFromPublicImage(filePath, { originalName = '', storageZone = 'public', isSensitive = false, forceEnableForTest = false } = {}) {
  const cfg = await aiConfig.getEffectiveAiConfig();

  if (!forceEnableForTest && (!cfg.localAiEnabled || !cfg.ocrEnabled)) {
    return {
      status: 'skipped_disabled',
      text: '',
      confidence: 0,
      languagesUsed: [],
      redactedCount: 0,
      reason: 'Local OCR is disabled in AI settings (opt-in privacy default).'
    };
  }

  if (storageZone !== 'public' || isSensitive || SENSITIVE_FILENAME_PATTERN.test(String(originalName || ''))) {
    return {
      status: 'skipped_private',
      text: '',
      confidence: 0,
      languagesUsed: [],
      redactedCount: 0,
      reason: 'Private or potentially sensitive identity/verification images are excluded from automatic OCR.'
    };
  }

  if (!filePath || !fs.existsSync(filePath)) {
    return {
      status: 'failed',
      text: '',
      confidence: 0,
      languagesUsed: [],
      redactedCount: 0,
      reason: 'Image file not found on disk.'
    };
  }

  const { langPath, languages } = resolveInstalledOcrLanguages(cfg);
  if (!langPath || languages.length === 0) {
    return {
      status: 'failed',
      text: '',
      confidence: 0,
      languagesUsed: [],
      redactedCount: 0,
      reason: 'Local Tesseract language files (eng.traineddata / ben.traineddata) are not installed in storage/ai-models/tessdata.'
    };
  }

  if (!sharp) {
    return {
      status: 'failed',
      text: '',
      confidence: 0,
      languagesUsed: [],
      redactedCount: 0,
      reason: 'Image processing module (sharp) is unavailable in this runtime.'
    };
  }

  const langSpec = languages.join('+');
  const primaryMetricKey = languages.includes('ben') ? 'ocr_ben' : 'ocr_eng';
  const t0 = performance.now();
  let worker = null;

  try {
    // Pre-validate and normalize image via sharp (protects against corrupt files & huge dimensions)
    const normalizedPng = await sharp(filePath, { limitInputPixels: cfg.maxImagePixels, failOn: 'error' })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .greyscale()
      .png()
      .toBuffer();

    const Tesseract = require('tesseract.js');
    // Check whether local files are gzipped or uncompressed
    const isGzip = fs.existsSync(path.join(langPath, `${languages[0]}.traineddata.gz`)) &&
      !fs.existsSync(path.join(langPath, `${languages[0]}.traineddata`));

    worker = await Tesseract.createWorker(langSpec, 1, {
      langPath,
      gzip: isGzip,
      cacheMethod: 'none',
      logger: () => {}
    });

    const result = await worker.recognize(normalizedPng);
    const rawText = result?.data?.text || '';
    const confidence = Number(((result?.data?.confidence || 0) / 100).toFixed(3));
    const sanitized = sanitizeOcrText(rawText);

    const latencyMs = performance.now() - t0;
    modelManager.recordMetric(primaryMetricKey, { latencyMs });

    return {
      status: 'completed',
      text: sanitized.text,
      confidence,
      languagesUsed: languages,
      redactedCount: sanitized.redactedCount,
      piiWarnings: sanitized.piiWarnings,
      latencyMs: Number(latencyMs.toFixed(2)),
      reason: null
    };
  } catch (err) {
    modelManager.recordMetric(primaryMetricKey, { error: err });
    return {
      status: 'failed',
      text: '',
      confidence: 0,
      languagesUsed: languages,
      redactedCount: 0,
      reason: `Local OCR failed: ${err.message}`
    };
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch (_) {
        // ignore
      }
    }
  }
}

module.exports = {
  SENSITIVE_FILENAME_PATTERN,
  sanitizeOcrText,
  resolveInstalledOcrLanguages,
  isEligibleForOcr,
  extractTextFromPublicImage
};
