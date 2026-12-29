'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
let sharp = null;
try {
  sharp = require('sharp');
} catch (_) {
  sharp = null;
}
const db = require('../../config/database');
const env = require('../../config/environment');
const aiConfig = require('../../config/ai');
const modelManager = require('./modelManager');

// Precomputed 32x32 1D DCT-II cosine table for fast pure-JS 64-bit pHash (<5 ms per image)
const DCT_SIZE = 32;
const LOW_FREQ = 8;
const COS_TABLE = Array.from({ length: LOW_FREQ }, (_, u) => {
  const alpha = u === 0 ? Math.sqrt(1 / DCT_SIZE) : Math.sqrt(2 / DCT_SIZE);
  return Array.from({ length: DCT_SIZE }, (_, x) => alpha * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * DCT_SIZE)));
});

/**
 * Privacy gate: ONLY eligible non-sensitive public item photos inside public uploads
 * may ever be hashed or visually indexed.
 * Private verification photos, ownership evidence, and flagged sensitive documents are strictly excluded.
 */
function isEligiblePublicImage(imageRow) {
  if (!imageRow) return false;
  if (imageRow.storage_zone !== 'public') return false;
  if (Number(imageRow.is_sensitive) === 1) return false;
  if (!imageRow.filename || String(imageRow.filename).includes('..')) return false;
  return true;
}

function resolvePublicImageAbsolutePath(filename) {
  const raw = String(filename || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw || raw.includes('..') || raw.includes('\0')) return null;

  // Support both direct uploads (filename in publicDir) and demo subfolder paths (demo/foo.jpg)
  const publicRoot = path.resolve(env.uploads.publicDir);
  const resolved = path.resolve(publicRoot, raw);
  if (resolved !== publicRoot && !resolved.startsWith(publicRoot + path.sep)) {
    return null;
  }
  return resolved;
}

function computeFileSha256(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Computes a genuine 64-bit 2D-DCT perceptual hash (pHash) from a local image file.
 * Robust to resizing, JPEG recompression, and minor brightness/aspect shifts.
 * NOTE: pHash detects exact/near-duplicate photographs, NOT two different photos of the same physical object.
 */
async function computePerceptualHashFromFile(filePath) {
  if (!sharp) {
    throw new Error('Image processing module (sharp) is unavailable in this runtime.');
  }
  const cfg = aiConfig.getEnvAiDefaults();
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Image file not found on local disk.');
  }

  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0 || stat.size > cfg.maxImageFileBytes) {
    throw new Error('Image file is empty or exceeds configured safety size limit.');
  }

  const t0 = performance.now();
  try {
    const fileSha256 = computeFileSha256(filePath);
    const img = sharp(filePath, { limitInputPixels: cfg.maxImagePixels, failOn: 'error' });
    const meta = await img.metadata();
    if (!meta || !meta.width || !meta.height) {
      throw new Error('Invalid or unreadable image metadata.');
    }

    // Normalize resolution to 32x32 grayscale first so pHash is invariant to source image dimensions
    const { data } = await sharp(filePath, { limitInputPixels: cfg.maxImagePixels, failOn: 'error' })
      .rotate()
      .resize(DCT_SIZE, DCT_SIZE, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    if (!data || data.length < DCT_SIZE * DCT_SIZE) {
      throw new Error('Failed to decode 32x32 grayscale pixel matrix.');
    }

    // Separable 2D DCT-II: first compute horizontal 1D DCT for top 8 frequencies on all 32 rows,
    // then vertical 1D DCT for top 8 frequencies -> 8x8 low-frequency block
    const temp = Array.from({ length: DCT_SIZE }, () => new Float64Array(LOW_FREQ));
    for (let y = 0; y < DCT_SIZE; y++) {
      const rowOffset = y * DCT_SIZE;
      for (let u = 0; u < LOW_FREQ; u++) {
        let sum = 0;
        const cosRow = COS_TABLE[u];
        for (let x = 0; x < DCT_SIZE; x++) {
          sum += data[rowOffset + x] * cosRow[x];
        }
        temp[y][u] = sum;
      }
    }

    const dct8x8 = [];
    for (let v = 0; v < LOW_FREQ; v++) {
      const cosCol = COS_TABLE[v];
      for (let u = 0; u < LOW_FREQ; u++) {
        let sum = 0;
        for (let y = 0; y < DCT_SIZE; y++) {
          sum += temp[y][u] * cosCol[y];
        }
        dct8x8.push(sum);
      }
    }

    // Arithmetic mean of the 63 AC coefficients (excluding DC at index 0) for brightness invariance
    // and stability on symmetric product photos (where median can sit on exact zero).
    let acSum = 0;
    for (let i = 1; i < 64; i++) acSum += dct8x8[i];
    const threshold = acSum / 63;

    // Pack 64 bits into 16 hex characters
    let hex = '';
    for (let i = 0; i < 64; i += 4) {
      let nibble = 0;
      for (let bit = 0; bit < 4; bit++) {
        const idx = i + bit;
        if (idx > 0 && dct8x8[idx] > threshold) {
          nibble |= 1 << (3 - bit);
        }
      }
      hex += nibble.toString(16);
    }

    const latencyMs = performance.now() - t0;
    modelManager.recordMetric('phash_dct', { latencyMs });

    return {
      phashHex: hex,
      fileSha256,
      width: meta.width,
      height: meta.height,
      latencyMs: Number(latencyMs.toFixed(2))
    };
  } catch (err) {
    modelManager.recordMetric('phash_dct', { error: err });
    throw err;
  }
}

/**
 * Bitwise Hamming distance between two 16-char hex 64-bit pHashes (0..64).
 */
function hammingDistance(hexA, hexB) {
  const a = String(hexA || '').trim().toLowerCase();
  const b = String(hexB || '').trim().toLowerCase();
  if (a.length !== 16 || b.length !== 16 || !/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) {
    return null;
  }
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x > 0) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

/**
 * Classifies a 64-bit pHash Hamming distance into calibrated human-readable bands.
 */
function classifyPhashDistance(distance) {
  const t = aiConfig.getEnvAiDefaults().thresholds;
  if (distance === null || distance === undefined) {
    return { level: 'unavailable', similarity: null, distance: null, isDuplicateImage: false, note: 'Perceptual hash unavailable.' };
  }
  const similarity = Number(Math.max(0, Math.min(1, 1 - distance / 64)).toFixed(4));
  if (distance <= t.phashExactMaxDistance) {
    return {
      level: 'exact_or_resized_duplicate',
      similarity,
      distance,
      isDuplicateImage: true,
      note: `Perceptual hash Hamming distance ${distance}/64 indicates an exact or resized duplicate photograph (not standalone proof of physical ownership).`
    };
  }
  if (distance <= t.phashNearDuplicateMax) {
    return {
      level: 'near_duplicate',
      similarity,
      distance,
      isDuplicateImage: true,
      note: `Perceptual hash Hamming distance ${distance}/64 indicates a near-duplicate or re-encoded version of the same photograph.`
    };
  }
  if (distance <= t.phashWeakMax) {
    return {
      level: 'weak_perceptual_match',
      similarity,
      distance,
      isDuplicateImage: false,
      note: `Perceptual hash Hamming distance ${distance}/64 shows mild low-frequency layout similarity.`
    };
  }
  return {
    level: 'distinct',
    similarity,
    distance,
    isDuplicateImage: false,
    note: `Perceptual hash Hamming distance ${distance}/64 indicates different photographs.`
  };
}

/**
 * Retrieves cached pHash for an eligible public `item_images` row, or computes & persists it.
 * Automatically recalculates if the file's SHA-256 changed on disk.
 */
async function getOrComputeImageHash(imageRow) {
  if (!isEligiblePublicImage(imageRow)) {
    return { eligible: false, reason: 'excluded_private_or_sensitive', hash: null };
  }

  const filePath = resolvePublicImageAbsolutePath(imageRow.filename);
  if (!filePath || !fs.existsSync(filePath)) {
    return { eligible: true, reason: 'file_missing', hash: null };
  }

  try {
    const currentSha = computeFileSha256(filePath);
    const existing = await db.queryOne(
      'SELECT * FROM report_image_hashes WHERE item_image_id = ?',
      [imageRow.id]
    );

    if (existing && existing.file_sha256 === currentSha) {
      return {
        eligible: true,
        cached: true,
        reason: null,
        hash: {
          itemImageId: existing.item_image_id,
          phashHex: existing.phash_hex,
          fileSha256: existing.file_sha256,
          width: existing.width,
          height: existing.height
        }
      };
    }

    const computed = await computePerceptualHashFromFile(filePath);
    if (existing) {
      await db.execute(
        `UPDATE report_image_hashes
         SET phash_hex = ?, file_sha256 = ?, width = ?, height = ?, updated_at = NOW()
         WHERE id = ?`,
        [computed.phashHex, computed.fileSha256, computed.width, computed.height, existing.id]
      );
    } else {
      await db.execute(
        `INSERT INTO report_image_hashes (item_image_id, report_type, report_id, phash_hex, file_sha256, width, height)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [imageRow.id, imageRow.report_type, imageRow.report_id, computed.phashHex, computed.fileSha256, computed.width, computed.height]
      );
    }

    return {
      eligible: true,
      cached: false,
      reason: null,
      hash: {
        itemImageId: imageRow.id,
        phashHex: computed.phashHex,
        fileSha256: computed.fileSha256,
        width: computed.width,
        height: computed.height
      },
      latencyMs: computed.latencyMs
    };
  } catch (err) {
    return { eligible: true, cached: false, reason: `hash_error: ${err.message}`, hash: null };
  }
}

/**
 * Indexes all eligible public images for a report into `report_image_hashes`.
 */
async function indexReportImageHashes(reportType, reportId) {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.imageSimilarityEnabled) {
    return { processed: 0, skipped: 0, hashes: [] };
  }

  const [images] = await db.query(
    `SELECT id, item_id, report_type, report_id, filename, storage_zone, is_sensitive
     FROM item_images
     WHERE report_type = ? AND report_id = ?
     ORDER BY id ASC`,
    [reportType, reportId]
  );

  const hashes = [];
  let skipped = 0;
  for (const img of images) {
    const res = await getOrComputeImageHash(img);
    if (res.hash) hashes.push(res.hash);
    else skipped += 1;
  }

  return { processed: hashes.length, skipped, hashes };
}

/**
 * Scans cached public image hashes for exact or near-duplicate photographs reused across reports.
 */
async function findReusedImagesAcrossReports(phashHex, { excludeReportType = null, excludeReportId = null, maxDistance = 10, limit = 200 } = {}) {
  if (!phashHex || phashHex.length !== 16) return [];

  const safeLimit = Math.max(10, Math.min(500, parseInt(limit, 10) || 200));
  const [rows] = await db.query(
    `SELECT rih.item_image_id, rih.report_type, rih.report_id, rih.phash_hex, rih.file_sha256
     FROM report_image_hashes rih
     JOIN item_images ii ON rih.item_image_id = ii.id
     WHERE ii.storage_zone = 'public' AND ii.is_sensitive = 0
     ORDER BY rih.id DESC
     LIMIT ${safeLimit}`
  );

  const hits = [];
  for (const row of rows) {
    if (excludeReportType && excludeReportId && row.report_type === excludeReportType && Number(row.report_id) === Number(excludeReportId)) {
      continue;
    }
    const dist = hammingDistance(phashHex, row.phash_hex);
    if (dist !== null && dist <= maxDistance) {
      hits.push({
        itemImageId: row.item_image_id,
        reportType: row.report_type,
        reportId: row.report_id,
        distance: dist,
        classification: classifyPhashDistance(dist)
      });
    }
  }
  hits.sort((a, b) => a.distance - b.distance);
  return hits;
}

module.exports = {
  isEligiblePublicImage,
  resolvePublicImageAbsolutePath,
  computeFileSha256,
  computePerceptualHashFromFile,
  hammingDistance,
  classifyPhashDistance,
  getOrComputeImageHash,
  indexReportImageHashes,
  findReusedImagesAcrossReports
};
