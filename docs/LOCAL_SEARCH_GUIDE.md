# Local Multilingual Smart Search Guide

## Overview
LostFinder Bangladesh performs 100% local, privacy-preserving multilingual search across **Bengali (বাংলা)**, **English**, **Banglish (Romanized Bengali)**, and mixed-language queries without any cloud search service.

## Implementation Architecture
- **Query Analyzer (`src/services/smartSearchService.js`):**
  1. **Unicode Normalization:** Applies NFC normalization and punctuation/whitespace cleanup via `textMatchingService.normalizeMultilingualText()`.
  2. **Exact Case ID Fast Path:** Queries matching `LF-BD-YYYY-XXXXXX` execute a direct indexed prefix lookup (`case_id LIKE 'LF-BD-...%'`).
  3. **Trilingual Concept Expansion:** Maps Bengali (`কালো মোবাইল`, `মানিব্যাগ`, `সাইকেল`), English (`black phone`, `wallet`, `bicycle`), and Banglish (`kalo mobile`, `manibag`, `saikel`) into canonical concepts and expands up to 12 searchable synonyms.
  4. **Typo-Tolerant Matching:** Uses bounded Damerau-Levenshtein edit distance (edit distance <= 1 for 4–6 character words, <= 2 for 7+ character words) so misspelled queries such as `samsng galxy` still rank matching reports cleanly.
  5. **Bounded Candidate Retrieval & Relevance Ranking:** Caps SQL candidate pulls at 160 rows (120 rows for typo-only fallback), ranks candidates by exact phrase, trilingual concept overlap, brand/color attributes, and token similarity, then paginates cleanly.

## Supported Filters
- Report type (`lost`, `found`, `all`)
- Category, Brand, Color
- Bangladesh Location hierarchy (Division -> District -> Upazila)
- Event date range (`date_from`, `date_to`)
- Report status (`published`, `matched`, `under_verification`, `recovered`)
- Sort order (`relevance`, `newest`, `oldest`, `event_desc`, `event_asc`)

## Verification
Verified in `tests/unit/local-enhancements.test.js` (`কালো মোবাইল`, `Black Samsung phone`, `kalo mobile`, `samsng galxy`) and `tests/integration/security-and-audit.test.js` (SQL injection & XSS resistance).
