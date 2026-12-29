'use strict';

const crypto = require('crypto');
const db = require('../../config/database');
const modelManager = require('./modelManager');

/**
 * Configurable Bengali / English / Banglish (Romanized Bengali) synonym groups.
 * Each canonical concept maps to normalized Bengali, English, and common Banglish variants.
 */
const TRILINGUAL_CONCEPT_DICTIONARY = {
  // Core item types
  mobile_phone: ['phone', 'mobile', 'smartphone', 'cellphone', 'handset', 'iphone', 'mobail', 'mobaile', 'mubail', 'fon', 'phn', 'মোবাইল', 'ফোন', 'স্মার্টফোন', 'হ্যান্ডসেট'],
  wallet: ['wallet', 'purse', 'moneybag', 'cardholder', 'manibag', 'manibeg', 'monibag', 'pars', 'মানিব্যাগ', 'মানি ব্যাগ', 'ওয়ালেট', 'পার্স', 'টাকার ব্যাগ'],
  bag: ['bag', 'backpack', 'schoolbag', 'handbag', 'shoulderbag', 'tote', 'satchel', 'beg', 'bakpak', 'skulbag', 'ব্যাগ', 'ব্যাকপ্যাক', 'স্কুলব্যাগ', 'হ্যান্ডব্যাগ', 'কাঁধের ব্যাগ'],
  bicycle: ['bicycle', 'cycle', 'bike', 'saikel', 'saykel', 'baikel', 'baisaykel', 'সাইকেল', 'বাইসাইকেল'],
  laptop: ['laptop', 'macbook', 'notebook', 'thinkpad', 'ultrabook', 'leptop', 'laptob', 'ল্যাপটপ'],
  tablet: ['tablet', 'ipad', 'tab', 'teblet', 'ট্যাবলেট', 'ট্যাব'],
  watch: ['watch', 'wristwatch', 'smartwatch', 'timepiece', 'ghori', 'ghari', 'hatghori', 'হাতঘড়ি', 'ঘড়ি', 'স্মার্টওয়াচ'],
  key: ['key', 'keys', 'keychain', 'keyring', 'chabi', 'cabi', 'chabir', 'চাবি', 'চাবির রিং', 'চাবির গোছা'],
  document: ['document', 'documents', 'certificate', 'nid', 'passport', 'license', 'licence', 'admit', 'idcard', 'smartcard', 'kagoj', 'kagojpotro', 'kagoz', 'porichoypotro', 'ডকুমেন্ট', 'কাগজপত্র', 'সার্টিফিকেট', 'পাসপোর্ট', 'পরিচয়পত্র', 'আইডি কার্ড', 'এনআইডি', 'ভোটার আইডি', 'লাইসেন্স'],
  earbuds: ['earbuds', 'earbud', 'airpods', 'headphone', 'headphones', 'earphone', 'earphones', 'hedfon', 'iarfon', 'হেডফোন', 'ইয়ারফোন', 'ইয়ারবাড', 'এয়ারপডস'],
  glasses: ['glasses', 'spectacles', 'sunglasses', 'eyeglass', 'choshma', 'chosma', 'chashma', 'চশমা', 'রোদচশমা'],
  umbrella: ['umbrella', 'chata', 'chhata', 'sata', 'ছাতা'],
  book: ['book', 'books', 'textbook', 'diary', 'khata', 'boi', 'boy', 'বই', 'খাতা', 'নোটবুক', 'ডায়েরি'],
  jewelry: ['jewelry', 'jewellery', 'ring', 'necklace', 'bracelet', 'earring', 'chain', 'gold', 'goyna', 'goina', 'angti', 'golar', 'গয়না', 'আংটি', 'চেইন', 'চুড়ি', 'সোনা'],
  charger: ['charger', 'adapter', 'powerbank', 'cable', 'charjar', 'pawarbank', 'চার্জার', 'পাওয়ার ব্যাংক', 'অ্যাডাপ্টার'],
  camera: ['camera', 'dslr', 'lens', 'kemera', 'ক্যামেরা'],
  luggage: ['luggage', 'suitcase', 'trolley', 'lagej', 'sutkes', 'লাগেজ', 'স্যুটকেস', 'ট্রলি'],
  clothing: ['jacket', 'coat', 'shirt', 'panjabi', 'saree', 'shoe', 'shoes', 'juta', 'jama', 'jeket', 'জ্যাকেট', 'শার্ট', 'পাঞ্জাবি', 'শাড়ি', 'জুতা'],
  pet: ['pet', 'cat', 'dog', 'bird', 'parrot', 'biral', 'bilai', 'kukur', 'pakhi', 'বিড়াল', 'কুকুর', 'পাখি'],

  // Colors
  color_black: ['black', 'charcoal', 'jetblack', 'matteblack', 'kalo', 'kala', 'কালো'],
  color_white: ['white', 'ivory', 'pearl', 'cream', 'shada', 'sada', 'সাদা'],
  color_blue: ['blue', 'navy', 'skyblue', 'cobalt', 'nil', 'neel', 'নীল'],
  color_red: ['red', 'maroon', 'crimson', 'burgundy', 'lal', 'laal', 'লাল', 'মেরুন'],
  color_green: ['green', 'olive', 'emerald', 'mint', 'shobuj', 'sobuj', 'সবুজ'],
  color_brown: ['brown', 'tan', 'chocolate', 'coffee', 'leather', 'badami', 'khoyeri', 'বাদামি', 'খয়েরি'],
  color_silver: ['silver', 'grey', 'gray', 'metallic', 'graphite', 'rupali', 'dhushor', 'রুপালি', 'ধূসর'],
  color_gold: ['gold', 'golden', 'rosegold', 'champagne', 'sonali', 'shonali', 'সোনালি'],
  color_pink: ['pink', 'rose', 'magenta', 'golapi', 'গোলাপি'],
  color_yellow: ['yellow', 'amber', 'mustard', 'holud', 'হলুদ'],
  color_purple: ['purple', 'violet', 'lavender', 'beguni', 'বেগুনি'],
  color_orange: ['orange', 'komola', 'কমলা'],

  // Actions & Events
  action_lost: ['lost', 'missing', 'dropped', 'misplaced', 'harano', 'hariye', 'hariyeche', 'harai', 'haraisi', 'হারানো', 'হারিয়েছে', 'হারিয়ে', 'হারিয়ে গেছে', 'খুঁজে পাচ্ছি না'],
  action_found: ['found', 'recovered', 'picked', 'pawa', 'peyechi', 'peyesi', 'paichi', 'paisi', 'পাইছি', 'পেয়েছি', 'পাওয়া গেছে', 'কুড়িয়ে পেয়েছি'],

  // Locations & Landmarks in Bangladesh
  loc_bus: ['bus', 'terminal', 'stand', 'counter', 'bas', 'busstand', 'বাস', 'বাসস্ট্যান্ড', 'বাস টার্মিনাল', 'কাউন্টার'],
  loc_train: ['train', 'railway', 'station', 'rail', 'relsteshon', 'ট্রেন', 'রেলস্টেশন', 'স্টেশন'],
  loc_university: ['university', 'campus', 'college', 'school', 'varsity', 'hall', 'bishwabidyaloy', 'বিশ্ববিদ্যালয়', 'ক্যাম্পাস', 'কলেজ', 'স্কুল'],
  loc_hospital: ['hospital', 'clinic', 'medical', 'haspatal', 'হাসপাতাল', 'ক্লিনিক', 'মেডিকেল'],
  loc_market: ['market', 'mall', 'bazar', 'bazaar', 'shop', 'shopping', 'bajar', 'বাজার', 'মার্কেট', 'শপিং মল'],
  loc_park: ['park', 'lake', 'garden', 'উদ্যান', 'পার্ক', 'লেক'],
  loc_dhaka: ['dhaka', 'daka', 'ঢাকা'],
  loc_chattogram: ['chattogram', 'chittagong', 'ctg', 'চট্টগ্রাম'],
  loc_rajshahi: ['rajshahi', 'রাজশাহী'],
  loc_khulna: ['khulna', 'খুলনা'],
  loc_sylhet: ['sylhet', 'silet', 'সিলেট'],
  loc_barishal: ['barishal', 'barisal', 'বরিশাল'],
  loc_rangpur: ['rangpur', 'রংপুর'],
  loc_mymensingh: ['mymensingh', 'ময়মনসিংহ'],
  loc_faridpur: ['faridpur', 'ফরিদপুর'],
  loc_cumilla: ['cumilla', 'comilla', 'কুমিল্লা'],
  loc_dhanmondi: ['dhanmondi', 'ধানমন্ডি'],
  loc_mirpur: ['mirpur', 'মিরপুর'],
  loc_uttara: ['uttara', 'উত্তরা'],
  loc_gulshan: ['gulshan', 'গুলশান'],
  loc_banani: ['banani', 'বনানী'],
  loc_bashundhara: ['bashundhara', 'বসুন্ধরা']
};

// Reverse lookup map: normalized token -> canonical concept key
const TOKEN_TO_CONCEPT = new Map();
const PHRASE_TO_CONCEPT = [];
for (const [concept, variants] of Object.entries(TRILINGUAL_CONCEPT_DICTIONARY)) {
  for (const v of variants) {
    const norm = v.normalize('NFC').toLowerCase().trim();
    if (norm.includes(' ')) {
      PHRASE_TO_CONCEPT.push({ phrase: norm, concept });
    } else {
      TOKEN_TO_CONCEPT.set(norm, concept);
    }
  }
}

// Canonical concept -> clean English phrase used to enrich Banglish text for multilingual neural embeddings
const CONCEPT_ENGLISH_GLOSS = {
  mobile_phone: 'mobile phone smartphone',
  wallet: 'leather wallet purse',
  bag: 'backpack bag',
  bicycle: 'bicycle cycle',
  laptop: 'laptop computer',
  tablet: 'tablet ipad',
  watch: 'wristwatch watch',
  key: 'keys keychain',
  document: 'identity document card certificate',
  earbuds: 'wireless earbuds headphones',
  glasses: 'eyeglasses sunglasses',
  umbrella: 'umbrella',
  book: 'book notebook',
  jewelry: 'jewelry ring necklace',
  charger: 'charger powerbank',
  camera: 'camera',
  luggage: 'travel luggage suitcase',
  clothing: 'clothing jacket shoes',
  pet: 'pet animal',
  color_black: 'black',
  color_white: 'white',
  color_blue: 'blue',
  color_red: 'red',
  color_green: 'green',
  color_brown: 'brown',
  color_silver: 'silver grey',
  color_gold: 'gold',
  color_pink: 'pink',
  color_yellow: 'yellow',
  color_purple: 'purple',
  color_orange: 'orange',
  action_lost: 'lost',
  action_found: 'found',
  loc_bus: 'bus terminal stand',
  loc_train: 'railway train station',
  loc_university: 'university campus college',
  loc_hospital: 'hospital clinic',
  loc_market: 'market shopping mall',
  loc_park: 'park lake',
  loc_dhaka: 'Dhaka',
  loc_chattogram: 'Chattogram',
  loc_rajshahi: 'Rajshahi',
  loc_khulna: 'Khulna',
  loc_sylhet: 'Sylhet',
  loc_barishal: 'Barishal',
  loc_rangpur: 'Rangpur',
  loc_mymensingh: 'Mymensingh',
  loc_faridpur: 'Faridpur',
  loc_cumilla: 'Cumilla',
  loc_dhanmondi: 'Dhanmondi',
  loc_mirpur: 'Mirpur',
  loc_uttara: 'Uttara',
  loc_gulshan: 'Gulshan',
  loc_banani: 'Banani',
  loc_bashundhara: 'Bashundhara'
};

const MULTILINGUAL_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'near', 'from', 'that', 'this', 'was', 'were', 'have', 'has',
  'very', 'some', 'into', 'onto', 'area', 'side', 'inside', 'outside', 'around', 'my', 'our',
  'his', 'her', 'its', 'a', 'an', 'in', 'on', 'at', 'of', 'to', 'is', 'are', 'item',
  // Common Bengali/Banglish function words
  'আমার', 'একটি', 'একটা', 'থেকে', 'কাছে', 'মধ্যে', 'দিয়ে', 'ছিল', 'হয়েছে', 'করে', 'দয়া', 'করে', 'যোগাযোগ', 'করুন',
  'amar', 'ekti', 'ekta', 'theke', 'er', 'ar', 'ebong', 'kore', 'chilo', 'geche', 'gese', 'keu', 'pele'
]);

const KNOWN_BRANDS = [
  'Samsung', 'Apple', 'iPhone', 'Xiaomi', 'Redmi', 'Realme', 'Oppo', 'Vivo', 'OnePlus',
  'Nokia', 'Tecno', 'Infinix', 'Walton', 'Symphony', 'Motorola', 'Huawei', 'Google Pixel',
  'HP', 'Dell', 'Lenovo', 'Asus', 'Acer', 'MacBook', 'Sony', 'Casio', 'Rolex', 'Seiko',
  'Titan', 'Apex', 'Bata', 'Lotto', 'Nike', 'Adidas', 'Canon', 'Nikon', 'Honda', 'Hero',
  'Duranta', 'Anker', 'JBL', 'Bose', 'Logitech', 'Aarong', 'Samsonite', 'Wildcraft', 'Fossil'
];

const BENGALI_CHAR_REGEX = /[\u0980-\u09FF]/;
const LATIN_CHAR_REGEX = /[a-zA-Z]/;

/**
 * Normalizes Bengali Unicode (NFC), removes zero-width joiners/noise, normalizes punctuation & whitespace.
 */
function normalizeMultilingualText(input) {
  if (!input) return '';
  return String(input)
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[।|•·–—]/g, ' ')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function detectLanguage(rawText) {
  const norm = normalizeMultilingualText(rawText);
  if (!norm) return 'unknown';
  const hasBengali = BENGALI_CHAR_REGEX.test(norm);
  const hasLatin = LATIN_CHAR_REGEX.test(norm);

  if (hasBengali && hasLatin) return 'mixed';
  if (hasBengali) return 'bengali';
  if (hasLatin) {
    // Check if Latin text uses Banglish vocabulary
    const banglishMarkers = [
      'harano', 'hariyeche', 'hariye', 'pawa', 'peyechi', 'paichi', 'paisi', 'kalo', 'shada',
      'sada', 'lal', 'nil', 'sobuj', 'shobuj', 'badami', 'manibag', 'chabi', 'ghori', 'choshma',
      'chata', 'saikel', 'mobail', 'amar', 'ekta', 'ekti', 'kagoj', 'biral', 'kukur', 'kache'
    ];
    const tokens = norm.split(' ');
    if (tokens.some((t) => banglishMarkers.includes(t))) {
      return 'banglish';
    }
    return 'english';
  }
  return 'unknown';
}

/**
 * Extracts normalized tokens AND canonical cross-lingual concepts from Bengali, English, or Banglish text.
 */
function extractTokensAndConcepts(rawText) {
  const normalized = normalizeMultilingualText(rawText);
  if (!normalized) {
    return { normalized: '', tokens: [], concepts: [], canonicalTokens: [], language: 'unknown' };
  }

  const language = detectLanguage(rawText);
  const concepts = new Set();

  // Match multi-word Bengali/English phrases first
  for (const { phrase, concept } of PHRASE_TO_CONCEPT) {
    if (normalized.includes(phrase)) {
      concepts.add(concept);
    }
  }

  const rawTokens = normalized.split(' ').filter(Boolean);
  const tokens = [];
  const canonicalTokens = new Set();

  for (const tok of rawTokens) {
    if (tok.length < 2) continue;
    // Strip common Bengali plural/case suffixes for matching (e.g., মোবাইলটি -> মোবাইল, ব্যাগে -> ব্যাগ)
    const stripped = tok.replace(/(টি|টা|গুলো|গুলি|তে|কে|র|এর)$/, '');
    const concept = TOKEN_TO_CONCEPT.get(tok) || (stripped.length >= 2 ? TOKEN_TO_CONCEPT.get(stripped) : null);

    if (concept) {
      concepts.add(concept);
      canonicalTokens.add(`__c:${concept}`);
    } else if (!MULTILINGUAL_STOP_WORDS.has(tok)) {
      tokens.push(tok);
      canonicalTokens.add(tok);
    }
  }

  for (const c of concepts) {
    canonicalTokens.add(`__c:${c}`);
  }

  return {
    normalized,
    language,
    tokens,
    concepts: Array.from(concepts),
    canonicalTokens: Array.from(canonicalTokens)
  };
}

/**
 * Builds an embedding-ready string that preserves the original Bengali/English text
 * AND appends canonical English concept glosses when Banglish or Bengali shorthand is detected,
 * significantly improving semantic alignment between Banglish ("kalo mobail") and Bengali/English ("কালো মোবাইল" / "black phone").
 */
function buildEmbeddingText(rawText) {
  const { normalized, concepts, language } = extractTokensAndConcepts(rawText);
  if (!normalized) return '';
  if (concepts.length === 0) return normalized;

  const glosses = concepts
    .map((c) => CONCEPT_ENGLISH_GLOSS[c])
    .filter(Boolean);

  if (language === 'banglish' || language === 'mixed' || glosses.length > 0) {
    return `${normalized} | ${glosses.join(' ')}`.slice(0, 1200);
  }
  return normalized.slice(0, 1200);
}

/**
 * Extracts structured attributes (itemType, brand, model, color, locationHints, distinctiveFeatures, reportIntent).
 */
function extractStructuredAttributes(rawText) {
  const raw = String(rawText || '').trim();
  const { normalized, language, concepts } = extractTokensAndConcepts(raw);

  // Intent
  let reportIntent = null;
  if (concepts.includes('action_found')) reportIntent = 'found';
  else if (concepts.includes('action_lost')) reportIntent = 'lost';

  // Item type concept
  const itemConcepts = concepts.filter(
    (c) => !c.startsWith('color_') && !c.startsWith('action_') && !c.startsWith('loc_')
  );
  const itemType = itemConcepts[0] || null;

  // Color
  const colorConcept = concepts.find((c) => c.startsWith('color_')) || null;
  const colorMap = {
    color_black: 'Black', color_white: 'White', color_blue: 'Blue', color_red: 'Red',
    color_green: 'Green', color_brown: 'Brown', color_silver: 'Silver', color_gold: 'Gold',
    color_pink: 'Pink', color_yellow: 'Yellow', color_purple: 'Purple', color_orange: 'Orange'
  };
  const color = colorConcept ? colorMap[colorConcept] : null;

  // Brand
  let brand = null;
  for (const b of KNOWN_BRANDS) {
    const rx = new RegExp(`\\b${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (rx.test(raw)) {
      brand = b === 'iPhone' || b === 'MacBook' ? 'Apple' : b;
      break;
    }
  }
  // Bengali brand cues
  if (!brand) {
    if (normalized.includes('স্যামসাং')) brand = 'Samsung';
    else if (normalized.includes('আইফোন') || normalized.includes('অ্যাপল')) brand = 'Apple';
    else if (normalized.includes('শাওমি') || normalized.includes('রেডমি')) brand = 'Xiaomi';
    else if (normalized.includes('ওয়ালটন')) brand = 'Walton';
    else if (normalized.includes('ডেল')) brand = 'Dell';
    else if (normalized.includes('এইচপি')) brand = 'HP';
    else if (normalized.includes('ক্যাসিও')) brand = 'Casio';
  }

  // Model token right after brand
  let model = null;
  if (brand) {
    const m = raw.match(new RegExp(`(?:${brand}|iPhone|MacBook|Galaxy|Redmi|ThinkPad|Pavilion)\\s+([A-Za-z0-9][A-Za-z0-9\\- ]{1,20})`, 'i'));
    if (m && m[1]) {
      const cleaned = m[1]
        .split(/\b(near|at|in|on|yesterday|today|lost|found|phone|mobile|laptop|bag|wallet|harano|pawa)\b/i)[0]
        .trim();
      if (cleaned.length >= 2 && cleaned.length <= 24) model = cleaned;
    }
  }

  // Location concepts
  const locationHints = concepts
    .filter((c) => c.startsWith('loc_'))
    .map((c) => CONCEPT_ENGLISH_GLOSS[c] || c.replace('loc_', ''));

  // Distinctive feature cues
  const featurePatterns = [
    /\b(scratch(?:ed|es)?|crack(?:ed)?|dent(?:ed)?|sticker|engraved|transparent case|blue case|black cover|broken strap|zipper|torn|faded)\b/gi,
    /(দাগ|ফাটা|স্টিকার|কভার|ভাঙা|চেইন নষ্ট)/g
  ];
  const distinctiveFeatures = [];
  for (const fp of featurePatterns) {
    const matches = raw.match(fp);
    if (matches) distinctiveFeatures.push(...matches.map((x) => x.trim()));
  }

  return {
    language,
    reportIntent,
    itemType,
    brand,
    model,
    color,
    locationHints,
    distinctiveFeatures: Array.from(new Set(distinctiveFeatures)),
    concepts
  };
}

/**
 * Pure deterministic multilingual lexical + trilingual concept overlap similarity (0..1).
 */
function computeMultilingualLexicalSimilarity(textA, textB) {
  const a = extractTokensAndConcepts(textA);
  const b = extractTokensAndConcepts(textB);
  if (a.canonicalTokens.length === 0 || b.canonicalTokens.length === 0) {
    return { score: null, matchedConcepts: [], matchedTokens: [] };
  }

  const setA = new Set(a.canonicalTokens);
  const setB = new Set(b.canonicalTokens);
  const matchedConcepts = [];
  const matchedTokens = [];

  // Exclude pure action words from inflating similarity ("lost" vs "found")
  const filteredA = [...setA].filter((t) => t !== '__c:action_lost' && t !== '__c:action_found');
  const filteredB = [...setB].filter((t) => t !== '__c:action_lost' && t !== '__c:action_found');
  const filteredSetB = new Set(filteredB);

  if (filteredA.length === 0 || filteredB.length === 0) {
    return { score: 0, matchedConcepts: [], matchedTokens: [] };
  }

  let weightHits = 0;
  for (const tok of filteredA) {
    if (filteredSetB.has(tok)) {
      weightHits += tok.startsWith('__c:') ? 1.25 : 1.0;
      if (tok.startsWith('__c:')) matchedConcepts.push(tok.slice(4));
      else matchedTokens.push(tok);
    } else if (!tok.startsWith('__c:') && tok.length >= 4) {
      for (const tb of filteredB) {
        if (!tb.startsWith('__c:') && tb.length >= 4 && (tok.startsWith(tb.slice(0, 4)) || tb.startsWith(tok.slice(0, 4)))) {
          weightHits += 0.5;
          matchedTokens.push(tok);
          break;
        }
      }
    }
  }

  const denom = Math.sqrt(filteredA.length * filteredB.length);
  const score = Math.min(1, denom > 0 ? weightHits / denom : 0);
  return {
    score: Number(score.toFixed(4)),
    matchedConcepts: Array.from(new Set(matchedConcepts)),
    matchedTokens: Array.from(new Set(matchedTokens))
  };
}

function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return null;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = Number(vecA[i]);
    const b = Number(vecB[i]);
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(-1, Math.min(1, raw));
}

function computeContentHash(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

/**
 * Runs real local ONNX neural text embedding inference when the local model is installed and enabled.
 * Falls back cleanly without throwing when models are absent or disabled.
 */
async function generateTextEmbedding(rawText) {
  const embText = buildEmbeddingText(rawText);
  if (!embText) {
    return { available: false, reason: 'empty_text', vector: null, dimensions: 0, modelName: null, latencyMs: 0 };
  }

  return modelManager.withModelLock(async () => {
    const handle = await modelManager.getTextEmbeddingPipeline();
    if (!handle.available || !handle.pipeline) {
      return {
        available: false,
        reason: handle.reason || 'model_unavailable',
        vector: null,
        dimensions: 0,
        modelName: handle.modelName,
        latencyMs: 0
      };
    }

    const t0 = performance.now();
    try {
      const output = await handle.pipeline(embText, { pooling: 'mean', normalize: true });
      const rawArr = Array.from(output.data || []);
      const vector = rawArr.map((v) => Number(Number(v).toFixed(6)));
      const latencyMs = performance.now() - t0;
      modelManager.recordMetric('text_embedding', { latencyMs });
      return {
        available: true,
        reason: null,
        vector,
        dimensions: vector.length,
        modelName: handle.modelName,
        latencyMs: Number(latencyMs.toFixed(2))
      };
    } catch (err) {
      modelManager.recordMetric('text_embedding', { error: err });
      return {
        available: false,
        reason: `inference_error: ${err.message}`,
        vector: null,
        dimensions: 0,
        modelName: handle.modelName,
        latencyMs: Number((performance.now() - t0).toFixed(2))
      };
    }
  });
}

/**
 * Builds canonical public text string for a report (NEVER includes private finder details or encrypted secrets).
 */
function buildPublicReportText(report) {
  return [
    report.item_name,
    report.brand,
    report.model,
    report.color,
    report.description,
    report.unique_characteristics,
    report.approximate_location
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
}

/**
 * Retrieves cached text embedding from `report_ai_embeddings`, or computes & persists it if missing or stale.
 */
async function getOrComputeReportTextEmbedding(reportType, report) {
  const sourceText = buildPublicReportText(report);
  const contentHash = computeContentHash(buildEmbeddingText(sourceText));
  const check = await modelManager.checkTextModelAvailable();

  if (!check.available) {
    return { available: false, cached: false, reason: check.reason, vector: null, modelName: check.modelName, contentHash };
  }

  const modelName = check.modelName;

  try {
    const existing = await db.queryOne(
      `SELECT id, content_hash, dimensions, vector_json
       FROM report_ai_embeddings
       WHERE report_type = ? AND report_id = ? AND embedding_type = 'text' AND image_slot_key = 'primary' AND model_name = ?`,
      [reportType, report.id, modelName]
    );

    if (existing && existing.content_hash === contentHash && existing.vector_json) {
      return {
        available: true,
        cached: true,
        reason: null,
        vector: JSON.parse(existing.vector_json),
        dimensions: existing.dimensions,
        modelName,
        contentHash
      };
    }

    const gen = await generateTextEmbedding(sourceText);
    if (!gen.available || !gen.vector) {
      return { available: false, cached: false, reason: gen.reason, vector: null, modelName, contentHash };
    }

    if (existing) {
      await db.execute(
        `UPDATE report_ai_embeddings
         SET content_hash = ?, dimensions = ?, vector_json = ?, updated_at = NOW()
         WHERE id = ?`,
        [contentHash, gen.dimensions, JSON.stringify(gen.vector), existing.id]
      );
    } else {
      await db.execute(
        `INSERT INTO report_ai_embeddings
         (report_type, report_id, item_id, embedding_type, image_slot_key, source_image_id, model_name, content_hash, dimensions, vector_json)
         VALUES (?, ?, ?, 'text', 'primary', NULL, ?, ?, ?, ?)`,
        [reportType, report.id, report.item_id, modelName, contentHash, gen.dimensions, JSON.stringify(gen.vector)]
      );
    }

    return {
      available: true,
      cached: false,
      reason: null,
      vector: gen.vector,
      dimensions: gen.dimensions,
      modelName,
      contentHash,
      latencyMs: gen.latencyMs
    };
  } catch (err) {
    return { available: false, cached: false, reason: err.message, vector: null, modelName, contentHash };
  }
}

/**
 * Computes combined multilingual text similarity between two texts,
 * optionally blending precomputed neural embeddings with trilingual concept/lexical matching.
 */
async function computeTextSimilarity(textA, textB, { vectorA = null, vectorB = null, computeEmbeddingsIfMissing = false } = {}) {
  const lexical = computeMultilingualLexicalSimilarity(textA, textB);
  let vA = vectorA;
  let vB = vectorB;
  let modelName = null;

  if ((!vA || !vB) && computeEmbeddingsIfMissing) {
    if (!vA) {
      const gA = await generateTextEmbedding(textA);
      if (gA.available) { vA = gA.vector; modelName = gA.modelName; }
    }
    if (!vB) {
      const gB = await generateTextEmbedding(textB);
      if (gB.available) { vB = gB.vector; modelName = modelName || gB.modelName; }
    }
  }

  let semanticScore = null;
  if (vA && vB) {
    const rawCos = cosineSimilarity(vA, vB);
    // Clamp negative cosine to 0 for similarity scale [0..1]
    semanticScore = rawCos === null ? null : Number(Math.max(0, rawCos).toFixed(4));
  }

  let combinedScore = lexical.score;
  let method = 'multilingual_lexical';

  if (semanticScore !== null && lexical.score !== null) {
    // 65% local neural multilingual embedding + 35% deterministic trilingual concept/token overlap
    combinedScore = Number((semanticScore * 0.65 + lexical.score * 0.35).toFixed(4));
    method = 'neural_hybrid';
  } else if (semanticScore !== null) {
    combinedScore = semanticScore;
    method = 'neural_only';
  }

  return {
    score: combinedScore,
    semanticScore,
    lexicalScore: lexical.score,
    method,
    modelName,
    matchedConcepts: lexical.matchedConcepts,
    matchedTokens: lexical.matchedTokens
  };
}

module.exports = {
  TRILINGUAL_CONCEPT_DICTIONARY,
  CONCEPT_ENGLISH_GLOSS,
  normalizeMultilingualText,
  detectLanguage,
  extractTokensAndConcepts,
  buildEmbeddingText,
  extractStructuredAttributes,
  computeMultilingualLexicalSimilarity,
  cosineSimilarity,
  computeContentHash,
  buildPublicReportText,
  generateTextEmbedding,
  getOrComputeReportTextEmbedding,
  computeTextSimilarity
};
