# Local PDF, CSV, Printable Receipts, Certificates & QR Code Guide

All document and QR generation runs 100% locally inside Node.js using `pdfkit` and `qrcode` with zero external services.

## 1. Local PDF Exports (`src/services/pdfExportService.js`)
- **Bengali Unicode Font Support:** Automatically resolves a local Unicode TrueType font (`src/assets/fonts/NotoSansBengali-Regular.ttf`, Windows `C:\Windows\Fonts\Nirmala.ttc`, or Linux Noto/DejaVu) and gracefully falls back to Helvetica without crashing or downloading anything from the internet.
- **Endpoints:**
  - `GET /admin/analytics/export.pdf?days=30|90|365|all` — Admin-only platform analytics summary.
  - `GET /reports/:type/:id/export.pdf` — Public Lost/Found report summary (zero private details).
  - `GET /claims/:id/receipt.pdf` — Authorized Claim Receipt (owner, claimant, or admin only; omits private evidence & internal review notes).
  - `GET /recoveries/:id/certificate.pdf` — Authorized Recovery Certificate (issued **strictly** for completed `recovery_records` with completed/approved claim status; returns `404` otherwise and `403` to unauthorized users).
  - `GET /profile/contributions.pdf` — Authenticated user's own contribution score, earned badges, and event log.

## 2. Formula-Injection-Safe CSV Exports (`src/services/csvExportService.js`)
Every exported cell passes through `sanitizeCsvCell()`, prefixing leading `=`, `+`, `-`, `@`, `\t`, or `\r` (including after leading whitespace) with a single quote (`'`) to neutralize Excel/LibreOffice CSV Formula Injection, and includes a UTF-8 BOM (`\uFEFF`) so Bengali text displays properly in spreadsheets.
- **Admin Endpoints (`requireAdmin`):**
  - `GET /admin/analytics/export.csv?days=...`
  - `GET /admin/exports/reports.csv?type=lost|found`
  - `GET /admin/exports/claims.csv`
  - `GET /admin/exports/recoveries.csv`
  - `GET /admin/users/export.csv`

## 3. Printable Claim Receipts & Recovery Certificates
- `GET /claims/:id/receipt` — Print-optimized HTML view + PDF download (authorized parties only).
- `GET /recoveries/:id/certificate` — Print-optimized Recovery Certificate + PDF download (authorized parties only, completed recoveries only).

## 4. Local Public QR Codes (`src/services/qrCodeService.js`)
- `GET /reports/:type/:id/qr.svg` — Local SVG QR code pointing strictly to the local public report URL (`http://localhost:3000/lost/:id` or `/found/:id`).
- `GET /reports/:type/:id/poster` — Print-friendly public Lost/Found notice poster with embedded QR code.
- **Privacy Guarantee:** Zero phone numbers, emails, private claim URLs, or verification details are embedded in QR codes or posters.
