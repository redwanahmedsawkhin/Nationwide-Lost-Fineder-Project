# AI Architecture & Matching Engine — LostFinder Bangladesh

## 1. Design Philosophy
1. **Optional External AI**: The platform operates 100% deterministically without an OpenAI API key.
2. **Transparent & Reproducible**: Match scores are deterministic mathematical calculations — never random numbers.
3. **Human-in-the-Loop**: AI never approves ownership claims, never invents missing report attributes, and never automatically bans users.

## 2. Weighted 9-Attribute Matching Model
Configurable via `platform_settings` (`matching_weights`) and implemented in `src/services/matchingService.js`:

| Attribute | Default Weight | Calculation Method |
|---|---:|---|
| Category Similarity | 15% | Exact category ID match (mismatch caps total score at 20%) |
| Item Name Similarity | 10% | Hybrid Jaccard token overlap (65%) + normalized Levenshtein similarity (35%) |
| Brand Similarity | 10% | Normalized string & substring similarity; explicit mismatch incurs conflict penalty |
| Model Similarity | 10% | Normalized token + edit-distance similarity |
| Color Similarity | 5% | Canonical English + Bangla color synonym mapping |
| Description Similarity | 15% | Stop-word filtered cosine/stem token overlap |
| Location Proximity | 15% | Hierarchical Bangladesh match (Local Area 100%, Upazila 92%, District 72%, Division 35%) + landmark token bonus + Haversine coordinate proximity when coordinates exist |
| Date & Time Similarity | 10% | Temporal plausibility curve (same day / found after lost preferred; found >2 days before lost flagged as temporal conflict) |
| Unique Characteristics | 10% | Token overlap against Found report public description & characteristics |
| **Total** | **100%** | |

Every stored match persists `match_score`, `attribute_scores_json`, `matched_attributes_json`, `missing_attributes_json`, and `conflicting_attributes_json`.

## 3. Modular AI Services (`src/services/aiService.js`)
- **Smart Report Assistant (`assistReportExtraction`)**:
  - When `AI_PROVIDER=openai` and `OPENAI_API_KEY` are set, invokes the configured Chat Completions endpoint with strict JSON output and timeout, then validates extracted categories/districts against the database.
  - Otherwise (or on network/API failure), falls back seamlessly to `parseReportLocally` using Bangladesh district/upazila lookups, brand/category/color dictionaries, landmark regex extraction, and relative date/time parsing (`yesterday`, `today`, `morning`, `evening`).
  - Returns `requiresUserReview: true` so the user always inspects and confirms form fields before submission.
- **Sensitive Information Detector (`privacyService.detectSensitiveInfo`)**: Detects Bangladesh phone numbers (`+8801...`/`01...`), emails, 15-digit IMEIs, 10/13/17-digit NIDs, 16-digit bank cards, and passport patterns.
- **Duplicate & Fraud Signals (`checkDuplicateAndFraudSignals`, `scanMessageForScamSignals`)**: Flags near-duplicate reports by the same user and advance-fee mobile banking solicitation keywords (`bKash/Nagad/Rocket` prepayment patterns) into `fraud_flags` for human administrator review.
- **Future Semantic & Vision Hooks**: `computeSemanticSimilarity` and `analyzeItemImageMetadata` provide clean integration points for vector embeddings and vision moderation models without changing controller contracts.
