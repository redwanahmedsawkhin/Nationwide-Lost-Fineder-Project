'use strict';

const fs = require('fs');
const path = require('path');

let sharp = null;
try {
  sharp = require('sharp');
} catch (_) {
  sharp = null;
}

const MAX_DIMENSION = 1600;
const THUMB_WIDTH = 480;
const THUMB_HEIGHT = 360;
const MAX_INPUT_PIXELS = 40_000_000; // Guard against decompression bombs

/**
 * Processes an uploaded public image locally using sharp:
 * - Validates image dimensions & prevents pixel-bomb uploads
 * - Auto-orients and strips EXIF/GPS metadata for user privacy
 * - Resizes oversized images to <= 1600px on the longest edge and compresses
 * - Generates a clean thumbnail (thumb_<filename>) in the same directory
 *
 * Gracefully degrades if sharp is unavailable or on synthetic minimal test buffers.
 */
async function processUploadedPublicImage(filePath, mimeType) {
  const result = {
    processed: false,
    exifStripped: false,
    width: null,
    height: null,
    fileSize: null,
    thumbnailFilename: null,
    rejected: false,
    rejectReason: null
  };

  if (!filePath || !fs.existsSync(filePath)) return result;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    return result;
  }

  result.fileSize = fs.statSync(filePath).size;
  if (!sharp) return result;

  try {
    const meta = await sharp(filePath, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    if (!meta || !meta.width || !meta.height) {
      return result;
    }

    if (meta.width < 1 || meta.height < 1 || meta.width * meta.height > MAX_INPUT_PIXELS) {
      result.rejected = true;
      result.rejectReason = 'Image dimensions are out of safe processing bounds.';
      return result;
    }

    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    const tmpOut = path.join(dir, `.proc-${Date.now()}-${base}`);

    // Re-encode without calling .withMetadata() -> strips EXIF, GPS, camera serials automatically
    let pipeline = sharp(filePath, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true
      });

    if (mimeType === 'image/jpeg') {
      pipeline = pipeline.jpeg({ quality: 84, mozjpeg: true });
    } else if (mimeType === 'image/png') {
      pipeline = pipeline.png({ compressionLevel: 8 });
    } else if (mimeType === 'image/webp') {
      pipeline = pipeline.webp({ quality: 82 });
    }

    const outInfo = await pipeline.toFile(tmpOut);
    fs.renameSync(tmpOut, filePath);

    result.processed = true;
    result.exifStripped = true;
    result.width = outInfo.width || meta.width;
    result.height = outInfo.height || meta.height;
    result.fileSize = outInfo.size || fs.statSync(filePath).size;

    // Generate thumbnail only for reasonably sized real images (skip tiny 1x1 test images)
    if (result.width >= 32 && result.height >= 32) {
      const thumbName = `thumb-${base.replace(/\.[^.]+$/, '.jpg')}`;
      const thumbPath = path.join(dir, thumbName);
      await sharp(filePath, { limitInputPixels: MAX_INPUT_PIXELS })
        .resize({
          width: THUMB_WIDTH,
          height: THUMB_HEIGHT,
          fit: 'cover',
          position: 'centre',
          withoutEnlargement: true
        })
        .jpeg({ quality: 78 })
        .toFile(thumbPath);
      result.thumbnailFilename = thumbName;
    }

    return result;
  } catch (err) {
    if (/Input image exceeds pixel limit/i.test(String(err.message || ''))) {
      result.rejected = true;
      result.rejectReason = 'Image resolution is too large to process safely.';
    }
    return result;
  }
}

module.exports = {
  processUploadedPublicImage,
  MAX_DIMENSION,
  THUMB_WIDTH,
  THUMB_HEIGHT
};
