# Implementation Changelog — Complete Local Integration & Final Polish

## Database Migration
- **`database/migrations/009_local_features_and_lifecycle.sql`** (MySQL 8 & SQLite 3 compatible):
  - Added `saved_items` (unique watchlist per user/report), `notification_preferences`, `contribution_events` (deduplicated via unique `event_key`), `user_badges` (unique per user/badge), and `report_events` (role-filtered report timeline).
  - Added `expires_at`, `archived_at`, `expiry_notified_at` to `lost_reports` and `found_reports`.
  - Added `thumbnail_filename`, `image_width`, `image_height` to `item_images`.
  - Added configurable `report_expiry_days`, `report_expiry_warning_days`, and `backup_retention_daily_days` platform settings.

## New Services & Modules
- `src/services/smartSearchService.js` — Multilingual Bengali/English/Banglish + typo-tolerant query analysis and bounded relevance ranking.
- `src/services/imageProcessingService.js` — Local `sharp` EXIF/GPS stripping, resizing (`<= 1600px`), compression, and thumbnail generation.
- `src/services/aiRecommendationService.js` — Privacy-safe public report recommendations for authenticated users.
- `src/services/suspiciousActivityService.js` — Explainable, strictly rule-based review flags for repeated rejected claims, bursts, and duplicate image reuse.
- `src/config/i18n.js` — Bilingual English/Bengali UI dictionary & middleware (`EN / বাংলা`).
- `src/services/savedItemService.js` — Saved watchlist toggle, listing, and match-alert notification hook.
- `src/services/contributionService.js` — Deduplicated event-based contribution scoring, real badges, and admin adjustment.
- `src/services/reportLifecycleService.js` — Report timeline events, safe expiry archiving (skipping active claims/handovers), and owner/admin reactivation.
- `src/services/pdfExportService.js` — Local `pdfkit` PDFs with local Bengali Unicode font support (Analytics, Report Summary, Claim Receipt, Recovery Certificate, Contribution Summary).
- `src/services/csvExportService.js` — Formula-injection-safe UTF-8 BOM CSV builder.
- `src/services/qrCodeService.js` — Local SVG & DataURL QR code generation for public reports only.
- `src/services/backupAdminService.js` — Secure admin wrapper reusing existing encrypted MySQL backup/verify/restore engine.
- `src/controllers/featureController.js` & `src/controllers/adminExtendedController.js`.

## Frontend, UX & PWA Additions
- `src/public/manifest.webmanifest`, `src/public/icons/icon-192.svg`, `src/public/icons/icon-512.svg`, `src/public/sw.js`, `src/views/pages/offline.ejs`.
- `src/public/js/drafts.js` — IndexedDB local form draft saving (non-sensitive public fields only).
- Upgraded `src/public/js/main.js`, `src/public/js/theme-init.js`, `src/public/js/admin-charts.js`, `src/public/css/main.css` with native `<dialog closedby="any">` image lightbox, graceful offline map fallback, non-intrusive keyboard shortcuts, 3-state theme selector, reduced-motion CSS, and print layouts.
- New views: `saved.ejs`, `poster.ejs`, `receipt.ejs`, `certificate.ejs`, `audit-logs.ejs`, `backups.ejs`, `offline.ejs`.
- Complete removal of all visible demo labels, badges, banners, and `is_demo` public API exposure while preserving internal isolation and production lockouts.

## Dependencies Added
- `pdfkit` — Local PDF generation (zero cloud dependency).
- `qrcode` — Local QR code generation (zero cloud dependency).
