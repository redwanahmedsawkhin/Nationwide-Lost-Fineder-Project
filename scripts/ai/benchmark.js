'use strict';

/**
 * Hardware-documented Local AI Performance & Accuracy Benchmark Script.
 * Measures REAL latencies, memory RSS, and similarity scores on this host.
 * Never fabricates numbers.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const textMatching = require('../../src/services/ai/textMatchingService');
const imageHashService = require('../../src/services/ai/imageHashService');
const imageMatchingService = require('../../src/services/ai/imageMatchingService');
const categoryPredictionService = require('../../src/services/ai/categoryPredictionService');
const ocrService = require('../../src/services/ai/ocrService');
const modelManager = require('../../src/services/ai/modelManager');

async function runBenchmarks() {
  const startRssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
  const hardware = {
    cpu: (os.cpus()[0] && os.cpus()[0].model) || 'Unknown',
    logicalThreads: os.cpus().length,
    totalRamGb: Number((os.totalmem() / (1024 ** 3)).toFixed(2)),
    nodeVersion: process.version,
    platform: `${process.platform} ${os.arch()}`
  };

  console.log('=== LostFinder Bangladesh — Local AI Benchmark ===');
  console.log('Hardware:', JSON.stringify(hardware));
  console.log('Initial Process RSS:', startRssMb, 'MB');

  const inspection = await modelManager.inspectLocalModels();
  console.log('\nInstalled Local Models:');
  for (const m of Object.values(inspection.models)) {
    console.log(` - ${m.key}: installed=${m.installed}, disk=${m.diskSizeMb} MB, kind=${m.kind}`);
  }

  // 1. Multilingual Text Embedding Latency & Cross-Lingual Cosine Accuracy
  const textPairs = [
    {
      label: 'Bengali vs English (same item)',
      a: 'ধানমন্ডি লেকের কাছে কালো স্যামসাং মোবাইল ফোন হারিয়ে গেছে',
      b: 'Black Samsung mobile phone lost near Dhanmondi Lake'
    },
    {
      label: 'Banglish vs English (same item)',
      a: 'amar kalo samsung mobail dhanmondi lake er kache hariyeche',
      b: 'Black Samsung mobile phone lost near Dhanmondi Lake'
    },
    {
      label: 'Bengali vs Banglish (wallet)',
      a: 'ঢাকা বিশ্ববিদ্যালয়ে বাদামি চামড়ার মানিব্যাগ হারিয়েছে',
      b: 'Dhaka university te badami leather manibag pawa geche'
    },
    {
      label: 'Unrelated pair (phone vs bicycle)',
      a: 'Black Samsung mobile phone lost near Dhanmondi Lake',
      b: 'লাল সাইকেল সিলেট রেলস্টেশনে পাওয়া গেছে'
    }
  ];

  console.log('\n[1] Multilingual Text Embedding Benchmarks (ONNX CPU, Offline):');
  const tCold0 = performance.now();
  const coldEmb = await textMatching.generateTextEmbedding(textPairs[0].a);
  const textColdMs = Number((performance.now() - tCold0).toFixed(2));
  console.log(` - Cold load + first inference: ${textColdMs} ms (available=${coldEmb.available}, dims=${coldEmb.dimensions})`);

  const warmLatencies = [];
  for (const pair of textPairs) {
    const t0 = performance.now();
    const res = await textMatching.computeTextSimilarity(pair.a, pair.b, { computeEmbeddingsIfMissing: true });
    const dt = Number((performance.now() - t0).toFixed(2));
    warmLatencies.push(dt / 2);
    console.log(` - ${pair.label}: combined=${res.score}, semanticCosine=${res.semanticScore}, lexical=${res.lexicalScore}, method=${res.method}, pairTime=${dt}ms`);
  }
  const avgWarmTextMs = Number((warmLatencies.reduce((s, v) => s + v, 0) / warmLatencies.length).toFixed(2));
  const afterTextRssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
  console.log(` - Avg warm single-text embedding latency: ~${avgWarmTextMs} ms | RSS: ${afterTextRssMb} MB`);

  // 2. 64-bit DCT pHash Latency & Duplicate Robustness on real demo images
  console.log('\n[2] 64-bit DCT pHash Benchmarks (Local Sharp):');
  const demoDir = path.resolve(__dirname, '..', '..', 'src', 'public', 'uploads', 'public', 'demo');
  const demoFiles = fs.existsSync(demoDir)
    ? fs.readdirSync(demoDir).filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f)).sort()
    : [];

  let imgA = null;
  let imgB = null;
  if (demoFiles.length >= 2) {
    imgA = path.join(demoDir, demoFiles[0]);
    imgB = path.join(demoDir, demoFiles[Math.floor(demoFiles.length / 2)]);
  }

  let phashTimes = [];
  let resizedTemp = null;
  if (imgA && imgB) {
    resizedTemp = path.join(os.tmpdir(), `lf-bench-resized-${Date.now()}.jpg`);
    await sharp(imgA).resize(320, 240).jpeg({ quality: 65 }).toFile(resizedTemp);

    const hA = await imageHashService.computePerceptualHashFromFile(imgA);
    const hAResized = await imageHashService.computePerceptualHashFromFile(resizedTemp);
    const hB = await imageHashService.computePerceptualHashFromFile(imgB);
    phashTimes = [hA.latencyMs, hAResized.latencyMs, hB.latencyMs];

    const distSame = imageHashService.hammingDistance(hA.phashHex, hA.phashHex);
    const distResized = imageHashService.hammingDistance(hA.phashHex, hAResized.phashHex);
    const distDifferent = imageHashService.hammingDistance(hA.phashHex, hB.phashHex);
    console.log(` - Sample A: ${path.basename(imgA)} (${hA.latencyMs} ms), Sample B: ${path.basename(imgB)} (${hB.latencyMs} ms)`);
    console.log(` - Hamming(A, A) = ${distSame}/64 | Hamming(A, A_resized_q65) = ${distResized}/64 | Hamming(A, B) = ${distDifferent}/64`);

    // 3. OpenCLIP Visual Embedding Latency & Cosine Separation
    console.log('\n[3] OpenCLIP Visual Embedding Benchmarks (ONNX CPU, Offline):');
    const cCold0 = performance.now();
    const clipA = await imageMatchingService.generateImageEmbeddingFromFile(imgA);
    const clipColdMs = Number((performance.now() - cCold0).toFixed(2));
    const clipAResized = await imageMatchingService.generateImageEmbeddingFromFile(resizedTemp);
    const clipB = await imageMatchingService.generateImageEmbeddingFromFile(imgB);

    const cosSame = clipA.available && clipAResized.available ? textMatching.cosineSimilarity(clipA.vector, clipAResized.vector) : null;
    const cosDiff = clipA.available && clipB.available ? textMatching.cosineSimilarity(clipA.vector, clipB.vector) : null;
    const afterClipRssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
    console.log(` - Cold load + first image: ${clipColdMs} ms (available=${clipA.available}, dims=${clipA.dimensions})`);
    console.log(` - Warm image inference: ${clipAResized.latencyMs} ms, ${clipB.latencyMs} ms | RSS: ${afterClipRssMb} MB`);
    console.log(` - Cosine(A, A_resized_q65) = ${cosSame?.toFixed(4)} | Cosine(A, distinct B) = ${cosDiff?.toFixed(4)}`);

    fs.unlinkSync(resizedTemp);
  }

  // 4. Local OCR Benchmark on a synthetic high-contrast label PNG
  console.log('\n[4] Local Tesseract OCR Benchmark (Offline tessdata):');
  const ocrPng = path.join(os.tmpdir(), `lf-bench-ocr-${Date.now()}.png`);
  const svg = `<svg width="600" height="140" xmlns="http://www.w3.org/2000/svg">
    <rect width="600" height="140" fill="white"/>
    <text x="30" y="65" font-size="34" font-family="Arial" fill="black">SAMSUNG GALAXY A54</text>
    <text x="30" y="115" font-size="24" font-family="Arial" fill="black">CALL 01712345678</text>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(ocrPng);
  const ocrRes = await ocrService.extractTextFromPublicImage(ocrPng, {
    originalName: 'phone-case-label.png',
    storageZone: 'public',
    isSensitive: false,
    forceEnableForTest: true
  });
  fs.unlinkSync(ocrPng);
  console.log(` - OCR status=${ocrRes.status}, latency=${ocrRes.latencyMs} ms, redactedPII=${ocrRes.redactedCount}, text=${JSON.stringify(ocrRes.text)}`);

  // 5. Category Prediction Benchmark
  const mockCats = [
    { id: 1, name: 'Mobile Phones', name_bn: 'মোবাইল ফোন', slug: 'mobile-phones', description: 'Smartphones and feature phones' },
    { id: 2, name: 'Wallets', name_bn: 'মানিব্যাগ', slug: 'wallets', description: 'Wallets and purses' },
    { id: 3, name: 'Bags', name_bn: 'ব্যাগ', slug: 'bags', description: 'Backpacks and handbags' },
    { id: 11, name: 'Bicycles', name_bn: 'সাইকেল', slug: 'bicycles', description: 'Bicycles and cycles' }
  ];
  const cat0 = performance.now();
  const catRes = await categoryPredictionService.predictCategory({
    text: 'আমার লাল সাইকেল হারিয়ে গেছে',
    categoriesOverride: mockCats,
    useSemantic: false
  });
  const catMs = Number((performance.now() - cat0).toFixed(2));
  console.log(`\n[5] Category Prediction (Bengali): suggested=${catRes.suggestedCategory?.name} (conf=${catRes.confidence}) in ${catMs} ms`);

  await modelManager.unloadAllModels();
  console.log('\nFinal RSS after unloading models:', Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)), 'MB');
}

runBenchmarks().catch((err) => {
  console.error('Benchmark error:', err);
  process.exit(1);
});
