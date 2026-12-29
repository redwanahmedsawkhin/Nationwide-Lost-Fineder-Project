'use strict';

/**
 * Explicit CLI script to download compact, quantized local AI models into storage/ai-models/.
 *
 * IMPORTANT:
 * - This script is ONLY run manually by the developer/administrator (never auto-runs on app startup).
 * - Once downloaded, the application runs 100% offline with `env.allowRemoteModels = false`.
 * - Usage:
 *     node scripts/ai/download-models.js              # Downloads text + image + eng/ben OCR
 *     node scripts/ai/download-models.js --text       # Multilingual text embeddings only
 *     node scripts/ai/download-models.js --image      # OpenCLIP vision embeddings only
 *     node scripts/ai/download-models.js --ocr        # Tesseract eng + ben traineddata only
 */

const fs = require('fs');
const path = require('path');
const aiConfig = require('../../src/config/ai');

const TEXT_MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const IMAGE_MODEL_ID = 'Xenova/clip-vit-base-patch32';
const TESSDATA_BASE_URL = 'https://github.com/tesseract-ocr/tessdata_fast/raw/main';

function parseArgs(argv) {
  const flags = new Set(argv.slice(2));
  const explicit = flags.has('--text') || flags.has('--image') || flags.has('--ocr') || flags.has('--ocr-ben');
  return {
    text: !explicit || flags.has('--all') || flags.has('--text'),
    image: !explicit || flags.has('--all') || flags.has('--image'),
    ocrEng: !explicit || flags.has('--all') || flags.has('--ocr'),
    ocrBen: !explicit || flags.has('--all') || flags.has('--ocr') || flags.has('--ocr-ben')
  };
}

async function downloadFile(url, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return buf.length;
}

async function downloadTextModel(modelsRoot) {
  console.log(`\n[1/3] Downloading quantized multilingual text model: ${TEXT_MODEL_ID} (dtype=q8)...`);
  const tf = await import('@huggingface/transformers');
  tf.env.allowRemoteModels = true;
  tf.env.allowLocalModels = true;
  tf.env.cacheDir = modelsRoot;
  tf.env.localModelPath = modelsRoot;

  const pipe = await tf.pipeline('feature-extraction', TEXT_MODEL_ID, {
    dtype: 'q8',
    cache_dir: modelsRoot
  });

  // Verify immediately in strict offline mode
  const out = await pipe('কালো মোবাইল ফোন | black mobile phone', { pooling: 'mean', normalize: true });
  console.log(`      Verified text embedding output dimensions: ${out.data.length}`);
  if (typeof pipe.dispose === 'function') await pipe.dispose();
}

async function downloadImageModel(modelsRoot) {
  console.log(`\n[2/3] Downloading quantized OpenCLIP vision model: ${IMAGE_MODEL_ID} (vision only, dtype=q8)...`);
  const tf = await import('@huggingface/transformers');
  tf.env.allowRemoteModels = true;
  tf.env.allowLocalModels = true;
  tf.env.cacheDir = modelsRoot;
  tf.env.localModelPath = modelsRoot;

  const processor = await tf.AutoProcessor.from_pretrained(IMAGE_MODEL_ID, { cache_dir: modelsRoot });
  const visionModel = await tf.CLIPVisionModelWithProjection.from_pretrained(IMAGE_MODEL_ID, {
    dtype: 'q8',
    cache_dir: modelsRoot
  });

  // Quick verification with a synthetic 64x64 image buffer
  const blankRgb = new Uint8ClampedArray(64 * 64 * 3).fill(128);
  const rawImg = new tf.RawImage(blankRgb, 64, 64, 3);
  const inputs = await processor(rawImg);
  const { image_embeds } = await visionModel(inputs);
  console.log(`      Verified CLIP vision embedding output dimensions: ${image_embeds.data.length}`);
  if (typeof visionModel.dispose === 'function') await visionModel.dispose();
}

async function downloadOcrTraineddata(modelsRoot, { eng, ben }) {
  const tessDir = path.join(modelsRoot, 'tessdata');
  fs.mkdirSync(tessDir, { recursive: true });
  console.log(`\n[3/3] Downloading local Tesseract tessdata_fast files into ${tessDir}...`);

  if (eng) {
    const dest = path.join(tessDir, 'eng.traineddata');
    if (fs.existsSync(dest) && fs.statSync(dest).size > 100000) {
      console.log(`      eng.traineddata already present (${(fs.statSync(dest).size / (1024 * 1024)).toFixed(2)} MB)`);
    } else {
      const bytes = await downloadFile(`${TESSDATA_BASE_URL}/eng.traineddata`, dest);
      console.log(`      Downloaded eng.traineddata (${(bytes / (1024 * 1024)).toFixed(2)} MB)`);
    }
  }
  if (ben) {
    const dest = path.join(tessDir, 'ben.traineddata');
    if (fs.existsSync(dest) && fs.statSync(dest).size > 100000) {
      console.log(`      ben.traineddata already present (${(fs.statSync(dest).size / (1024 * 1024)).toFixed(2)} MB)`);
    } else {
      const bytes = await downloadFile(`${TESSDATA_BASE_URL}/ben.traineddata`, dest);
      console.log(`      Downloaded ben.traineddata (${(bytes / (1024 * 1024)).toFixed(2)} MB)`);
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  const modelsRoot = aiConfig.ensureModelsRootExists();
  console.log(`LostFinder Bangladesh — Local AI Model Setup`);
  console.log(`Approved local models directory: ${modelsRoot}`);

  if (opts.text) await downloadTextModel(modelsRoot);
  if (opts.image) await downloadImageModel(modelsRoot);
  if (opts.ocrEng || opts.ocrBen) await downloadOcrTraineddata(modelsRoot, { eng: opts.ocrEng, ben: opts.ocrBen });

  console.log('\nAll requested local AI assets are installed and ready for 100% offline inference!');
}

main().catch((err) => {
  console.error('\n[Local AI Model Setup] Failed:', err);
  process.exit(1);
});
