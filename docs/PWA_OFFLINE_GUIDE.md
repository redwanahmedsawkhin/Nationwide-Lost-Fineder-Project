# Local-First PWA & Offline Fallback Guide

## Components Implemented
1. **Web App Manifest:** `src/public/manifest.webmanifest` (linked in `src/views/partials/header.ejs`) with local SVG app icons (`src/public/icons/icon-192.svg`, `icon-512.svg`).
2. **Security-Scoped Service Worker:** `src/public/sw.js`, registered automatically on `localhost`, `127.0.0.1`, or `https://` origins.
3. **Offline Fallback Page:** `GET /offline` (`src/views/pages/offline.ejs`).
4. **Online/Offline Status Banner:** `#lf-offline-banner` in the header automatically appears when the browser goes offline.
5. **Local Browser Drafts (IndexedDB):** `src/public/js/drafts.js` auto-saves unfinished Lost & Found report forms in browser IndexedDB (with `localStorage` fallback), lets users restore or discard drafts, and clears drafts on submit.

## Strict Security & Privacy Boundaries
- **Static-Only Caching:** `sw.js` caches ONLY non-sensitive static assets (`/css/`, `/js/`, `/icons/`, `/manifest.webmanifest`, `/offline`).
- **Never Cached Routes (`NEVER_CACHE_PREFIXES`):** `/auth`, `/dashboard`, `/profile`, `/claims`, `/chat`, `/admin`, `/notifications`, `/matches`, `/saved`, `/recoveries`, `/files/private`, and `/api/`.
- **No Shared-Device Leakage:** Authenticated HTML pages, private claim evidence, session tokens, and API responses are strictly excluded from Service Worker cache storage.
- **No Sensitive Draft Fields:** `drafts.js` uses an explicit allowlist of non-sensitive public fields only; CSRF tokens, passwords, serial numbers, IMEI numbers, hidden details, and verification answers are NEVER saved in browser storage.

## Realistic Scope
Database queries, logins, report submissions, claims, and notifications still require the local Node.js server and AMPPS MySQL database to be running.
