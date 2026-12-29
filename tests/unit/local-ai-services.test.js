'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const aiConfig = require('../../src/config/ai');
const modelManager = require('../../src/services/ai/modelManager');
const textMatching = require('../../src/services/ai/textMatchingService');
const imageHashService = require('../../src/services/ai/imageHashService');
const imageMatchingService = require('../../src/services/ai/imageMatchingService');
const categoryPredictionService = require('../../src/services/ai/categoryPredictionService');
const ocrService = require('../../src/services/ai/ocrService');
const matchingService = require('../../src/services/matchingService');
const aiOrchestrator = require('../../src/services/ai/aiMatchingOrchestrator');

const MOCK_CATEGORIES = [
  { id: 1, name: 'Mobile Phones', name_bn: 'মোবাইল ফোন', slug: 'mobile-phones', description: 'Smartphones' },
  { id: 2, name: 'Wallets', name_bn: 'মানিব্যাগ', slug: 'wallets', description: 'Leather wallets and purses' },
  { id: 3, name: 'Bags', name_bn: 'ব্যাগ', slug: 'bags', description: 'Backpacks and handbags' },
  { id: 4, name: 'Documents', name_bn: 'ডকুমেন্ট', slug: 'documents', description: 'ID cards, passports, certificates' },
  { id: 5, name: 'Laptops', name_bn: 'ল্যাপটপ', slug: 'laptops', description: 'Laptops and notebooks' },
  { id: 7, name: 'Watches', name_bn: 'ঘড়ি', slug: 'watches', description: 'Wristwatches and smartwatches' },
  { id: 8, name: 'Keys', name_bn: 'চাবি', slug: 'keys', description: 'House and vehicle keys' },
  { id: 11, name: 'Bicycles', name_bn: 'সাইকেল', slug: 'bicycles', description: 'Bicycles' }
];

test('AI-01: Bengali Unicode NFC normalization and trilingual concept matching', () => {
  // মোবাইল = Mobile = Phone = ফোন
  const bnPhone = textMatching.computeMultilingualLexicalSimilarity('কালো মোবাইল ফোন', 'Black phone mobile');
  assert.ok(bnPhone.score >= 0.85, `Expected >= 0.85, got ${bnPhone.score}`);
  assert.ok(bnPhone.matchedConcepts.includes('mobile_phone'));
  assert.ok(bnPhone.matchedConcepts.includes('color_black'));

  // কালো ব্যাগ = Black bag
  const bnBag = textMatching.computeMultilingualLexicalSimilarity('কালো ব্যাগ হারিয়েছে', 'Black backpack found');
  assert.ok(bnBag.score >= 0.85, `Expected >= 0.85, got ${bnBag.score}`);
  assert.ok(bnBag.matchedConcepts.includes('bag'));

  // হারানো মানিব্যাগ = Lost wallet
  const bnWallet = textMatching.computeMultilingualLexicalSimilarity('হারানো মানিব্যাগ', 'Lost wallet');
  assert.ok(bnWallet.score >= 0.85, `Expected >= 0.85, got ${bnWallet.score}`);
  assert.ok(bnWallet.matchedConcepts.includes('wallet'));

  // লাল সাইকেল = Red bicycle
  const bnBike = textMatching.computeMultilingualLexicalSimilarity('লাল সাইকেল', 'Red bicycle');
  assert.ok(bnBike.score >= 0.85, `Expected >= 0.85, got ${bnBike.score}`);
  assert.ok(bnBike.matchedConcepts.includes('bicycle'));
  assert.ok(bnBike.matchedConcepts.includes('color_red'));
});

test('AI-01: Banglish (Romanized Bengali) normalization, language detection & synonym matching', () => {
  assert.equal(textMatching.detectLanguage('amar kalo mobail hariyeche'), 'banglish');
  assert.equal(textMatching.detectLanguage('আমার কালো মোবাইল হারিয়েছে'), 'bengali');
  assert.equal(textMatching.detectLanguage('Lost black Samsung phone near Dhanmondi'), 'english');

  const sim = textMatching.computeMultilingualLexicalSimilarity(
    'amar kalo samsung mobail dhanmondi lake er kache hariyeche',
    'Black Samsung smartphone found near Dhanmondi Lake'
  );
  assert.ok(sim.score >= 0.65, `Expected Banglish-to-English score >= 0.65, got ${sim.score}`);
  assert.ok(sim.matchedConcepts.includes('mobile_phone'));
  assert.ok(sim.matchedConcepts.includes('color_black'));
  assert.ok(sim.matchedConcepts.includes('loc_dhanmondi'));

  const attrs = textMatching.extractStructuredAttributes('amar lal saikel sylhet rail station e hariyeche');
  assert.equal(attrs.reportIntent, 'lost');
  assert.equal(attrs.color, 'Red');
  assert.equal(attrs.itemType, 'bicycle');
});

test('AI-01: Local ONNX multilingual semantic embeddings separate Bengali/Banglish matches from unrelated items', async () => {
  const inspection = await modelManager.inspectLocalModels();
  if (!inspection.models.text_embedding.installed) {
    // Graceful skip check only when running on a machine where models were not downloaded
    const emb = await textMatching.generateTextEmbedding('কালো মোবাইল');
    assert.equal(emb.available, false);
    assert.equal(emb.reason, 'local_model_not_installed');
    return;
  }

  const same = await textMatching.computeTextSimilarity(
    'ধানমন্ডি লেকের কাছে কালো স্যামসাং মোবাইল ফোন হারিয়ে গেছে',
    'Black Samsung mobile phone found near Dhanmondi Lake',
    { computeEmbeddingsIfMissing: true }
  );
  const unrelated = await textMatching.computeTextSimilarity(
    'ধানমন্ডি লেকের কাছে কালো স্যামসাং মোবাইল ফোন হারিয়ে গেছে',
    'Red bicycle found at Sylhet railway station',
    { computeEmbeddingsIfMissing: true }
  );

  assert.equal(same.method, 'neural_hybrid');
  assert.ok(same.semanticScore >= 0.65, `Expected semantic score >= 0.65, got ${same.semanticScore}`);
  assert.ok(same.semanticScore > unrelated.semanticScore + 0.20, `Expected same (${same.semanticScore}) >> unrelated (${unrelated.semanticScore})`);
});

test('Model Manager & Config: path traversal is strictly rejected and missing models degrade gracefully', async () => {
  assert.throws(() => aiConfig.resolveSafeModelPath('../../etc/passwd'), /forbidden/i);
  assert.throws(() => aiConfig.resolveSafeModelPath('C:\\Windows\\System32'), /forbidden/i);
  assert.throws(() => aiConfig.resolveSafeModelPath('/abs/path'), /forbidden/i);

  // Temporarily point models dir to an empty folder inside storage/ to test missing-model fallback
  const emptyDir = path.resolve(aiConfig.DEFAULT_MODELS_DIR, '..', 'ai-models-empty-test');
  fs.mkdirSync(emptyDir, { recursive: true });
  const prevDir = process.env.LOCAL_AI_MODELS_DIR;
  process.env.LOCAL_AI_MODELS_DIR = path.relative(path.resolve(__dirname, '..', '..'), emptyDir);
  aiConfig.invalidateAiConfigCache();
  await modelManager.unloadAllModels();

  try {
    const textRes = await textMatching.generateTextEmbedding('Black phone');
    assert.equal(textRes.available, false);
    assert.equal(textRes.reason, 'local_model_not_installed');

    const imgRes = await imageMatchingService.generateImageEmbeddingFromFile(__filename);
    assert.equal(imgRes.available, false);
  } finally {
    if (prevDir === undefined) delete process.env.LOCAL_AI_MODELS_DIR;
    else process.env.LOCAL_AI_MODELS_DIR = prevDir;
    aiConfig.invalidateAiConfigCache();
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test('AI-02 Level A: 64-bit DCT pHash detects exact/resized duplicates and separates distinct images', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-phash-test-'));
  try {
    const img1 = path.join(tmpDir, 'item1.png');
    const img1Resized = path.join(tmpDir, 'item1-small.jpg');
    const img2 = path.join(tmpDir, 'item2.png');

    // Create two distinct textured synthetic item-like scenes (gradients mimic real camera shading)
    const svg1 = `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f8fafc"/><stop offset="100%" stop-color="#cbd5e1"/>
        </linearGradient>
        <linearGradient id="body1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#334155"/><stop offset="100%" stop-color="#0f172a"/>
        </linearGradient>
      </defs>
      <rect width="256" height="256" fill="url(#bg1)"/>
      <rect x="64" y="24" width="128" height="208" rx="18" fill="url(#body1)"/>
      <circle cx="128" cy="212" r="12" fill="#94a3b8"/>
    </svg>`;
    const svg2 = `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg2" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1e293b"/><stop offset="100%" stop-color="#0f172a"/>
        </linearGradient>
      </defs>
      <rect width="256" height="256" fill="url(#bg2)"/>
      <polygon points="128,20 236,220 20,220" fill="#ef4444"/>
      <circle cx="200" cy="60" r="32" fill="#facc15"/>
    </svg>`;

    await sharp(Buffer.from(svg1)).png().toFile(img1);
    await sharp(img1).resize(128, 128).jpeg({ quality: 70 }).toFile(img1Resized);
    await sharp(Buffer.from(svg2)).png().toFile(img2);

    const h1 = await imageHashService.computePerceptualHashFromFile(img1);
    const h1Small = await imageHashService.computePerceptualHashFromFile(img1Resized);
    const h2 = await imageHashService.computePerceptualHashFromFile(img2);

    assert.equal(h1.phashHex.length, 16);
    assert.equal(imageHashService.hammingDistance(h1.phashHex, h1.phashHex), 0);

    const distResized = imageHashService.hammingDistance(h1.phashHex, h1Small.phashHex);
    const distDiff = imageHashService.hammingDistance(h1.phashHex, h2.phashHex);
    assert.ok(distResized <= 6, `Expected resized duplicate distance <= 6, got ${distResized}`);
    assert.ok(distDiff > 12, `Expected distinct image distance > 12, got ${distDiff}`);

    const clsDup = imageHashService.classifyPhashDistance(distResized);
    assert.equal(clsDup.isDuplicateImage, true);
    assert.match(clsDup.note, /not standalone proof|near-duplicate/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AI-02 Level B: Local OpenCLIP visual embeddings work offline and handle corrupt images gracefully', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-clip-test-'));
  try {
    const corrupt = path.join(tmpDir, 'corrupt.jpg');
    fs.writeFileSync(corrupt, Buffer.from('not-a-valid-jpeg-image'));
    const badRes = await imageMatchingService.generateImageEmbeddingFromFile(corrupt);
    assert.equal(badRes.available, false);

    const inspection = await modelManager.inspectLocalModels();
    if (!inspection.models.image_embedding.installed) return;

    const demoDir = path.resolve(__dirname, '..', '..', 'src', 'public', 'uploads', 'public', 'demo');
    const demoFiles = fs.existsSync(demoDir) ? fs.readdirSync(demoDir).filter((f) => f.endsWith('.jpg')).sort() : [];
    if (demoFiles.length >= 2) {
      const aPath = path.join(demoDir, demoFiles[0]);
      const aCopy = path.join(tmpDir, 'resized.jpg');
      await sharp(aPath).resize(240, 240).jpeg({ quality: 75 }).toFile(aCopy);
      const bPath = path.join(demoDir, demoFiles[demoFiles.length - 1]);

      const embA = await imageMatchingService.generateImageEmbeddingFromFile(aPath);
      const embACopy = await imageMatchingService.generateImageEmbeddingFromFile(aCopy);
      const embB = await imageMatchingService.generateImageEmbeddingFromFile(bPath);

      assert.equal(embA.available, true);
      assert.equal(embA.dimensions, 512);
      const simSame = textMatching.cosineSimilarity(embA.vector, embACopy.vector);
      const simDiff = textMatching.cosineSimilarity(embA.vector, embB.vector);
      assert.ok(simSame >= 0.90, `Expected resized same-item CLIP cosine >= 0.90, got ${simSame}`);
      assert.ok(simSame > simDiff + 0.10, `Expected same (${simSame}) > diff (${simDiff})`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await modelManager.unloadAllModels();
  }
});

test('AI-03: Automatic category prediction maps Bengali, Banglish, and English inputs to real category IDs without silent override', async () => {
  const bn = await categoryPredictionService.predictCategory({
    text: 'আমার বাদামি চামড়ার মানিব্যাগ হারিয়ে গেছে',
    categoriesOverride: MOCK_CATEGORIES,
    useSemantic: false
  });
  assert.equal(bn.suggestedCategory.slug, 'wallets');
  assert.equal(bn.userOverrideRequired, true);
  assert.ok(bn.confidence >= 0.5);

  const banglish = await categoryPredictionService.predictCategory({
    text: 'kalo samsung mobail phone lost',
    categoriesOverride: MOCK_CATEGORIES,
    useSemantic: false
  });
  assert.equal(banglish.suggestedCategory.slug, 'mobile-phones');

  const bike = await categoryPredictionService.predictCategory({
    text: 'লাল সাইকেল পাওয়া গেছে',
    categoriesOverride: MOCK_CATEGORIES,
    useSemantic: false
  });
  assert.equal(bike.suggestedCategory.slug, 'bicycles');
});

test('AI-04: Optional OCR respects disabled default, skips private/ID images, and auto-redacts PII when enabled', async () => {
  // 1. Privacy gate on private / sensitive images
  assert.equal(ocrService.isEligibleForOcr({ storage_zone: 'private', is_sensitive: 0, filename: 'photo.jpg', original_name: 'photo.jpg' }).eligible, false);
  assert.equal(ocrService.isEligibleForOcr({ storage_zone: 'public', is_sensitive: 1, filename: 'photo.jpg', original_name: 'photo.jpg' }).eligible, false);
  assert.equal(ocrService.isEligibleForOcr({ storage_zone: 'public', is_sensitive: 0, filename: 'my_nid_card.jpg', original_name: 'my_nid_card.jpg' }).eligible, false);
  assert.equal(ocrService.isEligibleForOcr({ storage_zone: 'public', is_sensitive: 0, filename: 'backpack.jpg', original_name: 'backpack.jpg' }).eligible, true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-ocr-test-'));
  try {
    const labelPng = path.join(tmpDir, 'bag-tag.png');
    const svg = `<svg width="640" height="160" xmlns="http://www.w3.org/2000/svg">
      <rect width="640" height="160" fill="white"/>
      <text x="25" y="65" font-size="34" font-family="Arial" fill="black">APEX BACKPACK DHAKA</text>
      <text x="25" y="120" font-size="26" font-family="Arial" fill="black">01712345678</text>
    </svg>`;
    await sharp(Buffer.from(svg)).png().toFile(labelPng);

    // 2. When disabled (default), returns skipped_disabled cleanly
    const disabledRes = await ocrService.extractTextFromPublicImage(labelPng, {
      originalName: 'bag-tag.png',
      storageZone: 'public',
      isSensitive: false,
      forceEnableForTest: false
    });
    assert.equal(disabledRes.status, 'skipped_disabled');

    // 3. When private zone, always skipped even if forceEnableForTest=true
    const privateRes = await ocrService.extractTextFromPublicImage(labelPng, {
      originalName: 'bag-tag.png',
      storageZone: 'private',
      isSensitive: false,
      forceEnableForTest: true
    });
    assert.equal(privateRes.status, 'skipped_private');

    // 4. When enabled on a public non-sensitive image (if tessdata installed), extracts text & redacts phone number
    const cfg = aiConfig.getEnvAiDefaults();
    const installed = ocrService.resolveInstalledOcrLanguages(cfg);
    if (installed.languages.includes('eng')) {
      const enabledRes = await ocrService.extractTextFromPublicImage(labelPng, {
        originalName: 'bag-tag.png',
        storageZone: 'public',
        isSensitive: false,
        forceEnableForTest: true
      });
      assert.equal(enabledRes.status, 'completed');
      assert.match(enabledRes.text, /APEX|DHAKA/i);
      assert.doesNotMatch(enabledRes.text, /01712345678/, 'Phone number must be redacted from OCR output');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AI-05: Unified orchestrator blends signals without double-counting, stays neutral on missing photos, and generates safe explanations', () => {
  const lost = {
    category_id: 1,
    item_name: 'কালো স্যামসাং মোবাইল',
    brand: 'Samsung',
    model: 'Galaxy A54',
    color: 'কালো',
    description: 'ধানমন্ডি লেকের কাছে কালো স্যামসাং মোবাইল হারিয়েছে',
    unique_characteristics: 'Transparent case',
    division_id: 1,
    district_id: 1,
    upazila_id: 10,
    approximate_location: 'Dhanmondi Lake',
    lost_date: '2026-03-10'
  };
  const found = {
    category_id: 1,
    item_name: 'Black Samsung Mobile Phone',
    brand: 'Samsung',
    model: 'Galaxy A54',
    color: 'Black',
    description: 'Black Samsung phone found near Dhanmondi Lake walking area',
    unique_characteristics: null,
    division_id: 1,
    district_id: 1,
    upazila_id: 10,
    approximate_location: 'Dhanmondi Lake bench',
    found_date: '2026-03-10'
  };

  const base = matchingService.calculateMatch(lost, found);
  const unified = aiOrchestrator.calculateUnifiedMatch(base, {
    lost,
    found,
    textSim: { score: 0.88, semanticScore: 0.86, lexicalScore: 0.91, method: 'neural_hybrid', matchedConcepts: ['mobile_phone', 'color_black'] },
    visualComp: null,
    localAiEnabled: true
  });

  assert.ok(unified.matchScore >= 80, `Expected high unified score >= 80, got ${unified.matchScore}`);
  assert.equal(unified.visualScore, null);
  assert.match(unified.explanationText, /Possible match because/i);
  assert.match(unified.explanationText, /do not verify ownership/i);

  // When disabled, returns pure deterministic fallback
  const fallback = aiOrchestrator.calculateUnifiedMatch(base, { lost, found, localAiEnabled: false });
  assert.equal(fallback.matchingEngineMode, 'deterministic');
  assert.equal(fallback.matchScore, base.matchScore);
});
