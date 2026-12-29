'use strict';

const db = require('../../config/database');
const aiConfig = require('../../config/ai');
const textMatching = require('./textMatchingService');

/**
 * Maps canonical category slugs (from seeded `categories` table) to trilingual concepts,
 * keywords, and brand cues. Never creates duplicate categories — always resolves against DB `categories`.
 */
const CATEGORY_RULES = {
  'mobile-phones': {
    concepts: ['mobile_phone'],
    keywords: ['smartphone', 'iphone', 'galaxy', 'redmi', 'realme', 'oppo', 'vivo', 'oneplus', 'tecno', 'infinix', 'walton', 'symphony', 'pixel', 'handset', 'sim', 'imei', 'মোবাইল', 'ফোন'],
    brands: ['apple', 'samsung', 'xiaomi', 'realme', 'oppo', 'vivo', 'oneplus', 'nokia', 'tecno', 'infinix', 'walton', 'symphony', 'motorola', 'huawei', 'google pixel']
  },
  wallets: {
    concepts: ['wallet'],
    keywords: ['wallet', 'purse', 'moneybag', 'cardholder', 'leather wallet', 'bifold', 'মানিব্যাগ', 'ওয়ালেট', 'পার্স'],
    brands: ['apex', 'aarong', 'bata', 'fossil']
  },
  bags: {
    concepts: ['bag', 'luggage'],
    keywords: ['bag', 'backpack', 'schoolbag', 'handbag', 'shoulder bag', 'tote', 'luggage', 'suitcase', 'trolley', 'briefcase', 'ব্যাগ', 'ব্যাকপ্যাক', 'স্কুলব্যাগ'],
    brands: ['samsonite', 'wildcraft', 'nike', 'adidas', 'apex']
  },
  documents: {
    concepts: ['document'],
    keywords: ['nid', 'passport', 'certificate', 'license', 'licence', 'admit card', 'id card', 'student id', 'smart card', 'transcript', 'folder', 'ডকুমেন্ট', 'সার্টিফিকেট', 'পাসপোর্ট', 'পরিচয়পত্র', 'আইডি'],
    brands: []
  },
  laptops: {
    concepts: ['laptop'],
    keywords: ['laptop', 'macbook', 'thinkpad', 'pavilion', 'inspiron', 'ideapad', 'vivobook', 'ultrabook', 'chromebook', 'ল্যাপটপ'],
    brands: ['dell', 'hp', 'lenovo', 'asus', 'acer']
  },
  tablets: {
    concepts: ['tablet'],
    keywords: ['tablet', 'ipad', 'galaxy tab', 'kindle', 'ট্যাবলেট', 'ট্যাব'],
    brands: []
  },
  watches: {
    concepts: ['watch'],
    keywords: ['watch', 'wristwatch', 'smartwatch', 'analog watch', 'strap', 'dial', 'ঘড়ি', 'হাতঘড়ি', 'স্মার্টওয়াচ'],
    brands: ['casio', 'rolex', 'seiko', 'titan', 'fossil']
  },
  keys: {
    concepts: ['key'],
    keywords: ['key', 'keys', 'keychain', 'keyring', 'car key', 'bike key', 'house key', 'padlock', 'চাবি', 'চাবির'],
    brands: []
  },
  jewelry: {
    concepts: ['jewelry'],
    keywords: ['ring', 'necklace', 'bracelet', 'earring', 'pendant', 'bangle', 'gold chain', 'silver ring', 'jewelry', 'গয়না', 'আংটি', 'চেইন', 'চুড়ি'],
    brands: []
  },
  electronics: {
    concepts: ['earbuds', 'charger', 'camera'],
    keywords: ['earbud', 'earbuds', 'airpods', 'headphone', 'headphones', 'earphone', 'charger', 'powerbank', 'power bank', 'camera', 'dslr', 'speaker', 'pendrive', 'hard drive', 'mouse', 'keyboard', 'হেডফোন', 'ইয়ারবাড', 'চার্জার', 'ক্যামেরা'],
    brands: ['sony', 'anker', 'jbl', 'bose', 'logitech', 'canon', 'nikon']
  },
  bicycles: {
    concepts: ['bicycle'],
    keywords: ['bicycle', 'cycle', 'mountain bike', 'helmet', 'pedal', 'সাইকেল', 'বাইসাইকেল'],
    brands: ['duranta', 'hero', 'honda']
  },
  clothing: {
    concepts: ['clothing'],
    keywords: ['jacket', 'coat', 'shirt', 'saree', 'panjabi', 'shoe', 'shoes', 'sneaker', 'cap', 'shawl', 'জ্যাকেট', 'শার্ট', 'জুতা', 'পাঞ্জাবি'],
    brands: ['bata', 'lotto', 'nike', 'adidas', 'aarong']
  },
  books: {
    concepts: ['book'],
    keywords: ['book', 'books', 'textbook', 'notebook', 'diary', 'novel', 'khata', 'বই', 'খাতা', 'ডায়েরি'],
    brands: []
  },
  pets: {
    concepts: ['pet'],
    keywords: ['cat', 'dog', 'bird', 'parrot', 'kitten', 'puppy', 'pet', 'collar', 'বিড়াল', 'কুকুর', 'পাখি'],
    brands: []
  },
  accessories: {
    concepts: ['glasses', 'umbrella'],
    keywords: ['umbrella', 'glasses', 'spectacles', 'sunglasses', 'belt', 'water bottle', 'lunchbox', 'চশমা', 'ছাতা'],
    brands: []
  }
};

// In-memory cache of category prototype text embeddings keyed by modelName
let categoryPrototypeCache = {
  modelName: null,
  vectors: new Map()
};

function clearCategoryPrototypeCache() {
  categoryPrototypeCache = { modelName: null, vectors: new Map() };
}

async function getCategoryPrototypeVectors(categories) {
  const cfg = await aiConfig.getEffectiveAiConfig();
  if (!cfg.localAiEnabled || !cfg.semanticTextEnabled) return null;

  const firstProbe = await textMatching.generateTextEmbedding('probe');
  if (!firstProbe.available || !firstProbe.modelName) return null;

  if (categoryPrototypeCache.modelName === firstProbe.modelName && categoryPrototypeCache.vectors.size === categories.length) {
    return categoryPrototypeCache.vectors;
  }

  const map = new Map();
  for (const cat of categories) {
    const rule = CATEGORY_RULES[cat.slug] || { keywords: [] };
    const protoText = [cat.name, cat.name_bn, cat.description, ...rule.keywords.slice(0, 8)]
      .filter(Boolean)
      .join(' ');
    const emb = await textMatching.generateTextEmbedding(protoText);
    if (emb.available && emb.vector) {
      map.set(cat.id, emb.vector);
    }
  }

  if (map.size > 0) {
    categoryPrototypeCache = { modelName: firstProbe.modelName, vectors: map };
    return map;
  }
  return null;
}

/**
 * Predicts the best matching category ID from the existing `categories` table using
 * trilingual text normalization + attribute extraction + optional local semantic embeddings.
 * Always returns `userOverrideRequired: true` — callers must never silently overwrite user choices.
 */
async function predictCategory({ text = '', itemName = '', brand = '', description = '', categoriesOverride = null, useSemantic = true } = {}) {
  const combined = [itemName, brand, description, text].filter(Boolean).join(' ').trim();
  if (combined.length < 2) {
    return {
      suggestedCategory: null,
      confidence: 0,
      alternatives: [],
      extractedAttributes: textMatching.extractStructuredAttributes(''),
      method: 'insufficient_input',
      userOverrideRequired: true
    };
  }

  const categories = categoriesOverride || (await db.query(
    'SELECT id, name, name_bn, slug, description FROM categories WHERE is_active = 1 ORDER BY sort_order ASC'
  ))[0];

  if (!categories || categories.length === 0) {
    return {
      suggestedCategory: null,
      confidence: 0,
      alternatives: [],
      extractedAttributes: textMatching.extractStructuredAttributes(combined),
      method: 'no_categories',
      userOverrideRequired: true
    };
  }

  const extracted = textMatching.extractStructuredAttributes(combined);
  const { normalized, concepts } = textMatching.extractTokensAndConcepts(combined);
  const conceptSet = new Set(concepts);
  const lowerBrand = String(brand || extracted.brand || '').toLowerCase();

  // Optional local neural semantic similarity against category prototypes
  let inputVec = null;
  let protoMap = null;
  if (useSemantic) {
    const cfg = await aiConfig.getEffectiveAiConfig();
    if (cfg.localAiEnabled && cfg.semanticTextEnabled) {
      const emb = await textMatching.generateTextEmbedding(combined);
      if (emb.available && emb.vector) {
        inputVec = emb.vector;
        protoMap = await getCategoryPrototypeVectors(categories);
      }
    }
  }

  const scored = [];
  for (const cat of categories) {
    const rule = CATEGORY_RULES[cat.slug] || { concepts: [], keywords: [], brands: [] };
    let ruleScore = 0;
    const reasons = [];

    // 1. Direct trilingual concept match (strongest signal, handles Bengali + Banglish + English)
    for (const c of rule.concepts) {
      if (conceptSet.has(c)) {
        ruleScore += 0.65;
        reasons.push(`concept:${c}`);
      }
    }

    // 2. Direct keyword hits (both in normalized text and category name)
    let kwHits = 0;
    for (const kw of rule.keywords) {
      const kNorm = kw.normalize('NFC').toLowerCase();
      if (normalized.includes(kNorm)) {
        kwHits += 1;
        if (reasons.length < 4) reasons.push(`keyword:${kw}`);
      }
    }
    if (kwHits > 0) {
      ruleScore += Math.min(0.45, kwHits * 0.22);
    }

    // 3. Brand-to-category cue (only adds moderate boost so e.g. "Samsung charger" stays Electronics)
    if (lowerBrand && rule.brands.includes(lowerBrand)) {
      ruleScore += 0.20;
      reasons.push(`brand:${lowerBrand}`);
    }

    // 4. Direct category name mention
    const catNameNorm = String(cat.name || '').toLowerCase().replace(/s$/, '');
    if (catNameNorm.length >= 3 && normalized.includes(catNameNorm)) {
      ruleScore += 0.35;
      reasons.push(`category_name:${cat.name}`);
    }

    ruleScore = Math.min(1, ruleScore);

    // 5. Optional neural semantic boost
    let semScore = null;
    if (inputVec && protoMap && protoMap.has(cat.id)) {
      const cos = textMatching.cosineSimilarity(inputVec, protoMap.get(cat.id));
      if (cos !== null) {
        semScore = Math.max(0, cos);
      }
    }

    let finalScore;
    if (semScore !== null) {
      finalScore = ruleScore > 0
        ? Math.min(0.99, ruleScore * 0.72 + semScore * 0.35)
        : Math.max(0, (semScore - 0.30) * 0.85);
    } else {
      finalScore = ruleScore;
    }

    scored.push({
      id: cat.id,
      name: cat.name,
      name_bn: cat.name_bn,
      slug: cat.slug,
      confidence: Number(Math.max(0, Math.min(0.99, finalScore)).toFixed(3)),
      ruleScore: Number(ruleScore.toFixed(3)),
      semanticScore: semScore === null ? null : Number(semScore.toFixed(3)),
      reasons
    });
  }

  scored.sort((a, b) => b.confidence - a.confidence);
  const top = scored[0];
  const minConfidence = 0.22;

  if (!top || top.confidence < minConfidence) {
    return {
      suggestedCategory: null,
      confidence: top ? top.confidence : 0,
      alternatives: scored.slice(0, 3).filter((x) => x.confidence > 0.1),
      extractedAttributes: extracted,
      method: inputVec ? 'hybrid_semantic' : 'multilingual_keyword',
      userOverrideRequired: true
    };
  }

  return {
    suggestedCategory: {
      id: top.id,
      name: top.name,
      name_bn: top.name_bn,
      slug: top.slug
    },
    confidence: top.confidence,
    reasons: top.reasons,
    alternatives: scored.slice(1, 3).filter((x) => x.confidence >= 0.18),
    extractedAttributes: extracted,
    method: inputVec ? 'hybrid_semantic' : 'multilingual_keyword',
    userOverrideRequired: true
  };
}

module.exports = {
  CATEGORY_RULES,
  predictCategory,
  clearCategoryPrototypeCache
};
