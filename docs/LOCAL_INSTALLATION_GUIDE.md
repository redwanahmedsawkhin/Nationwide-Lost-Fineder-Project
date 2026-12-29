# Local Installation & Quick Start Guide

## 1. Prerequisites
- **Node.js** `>= 20.0.0` (`node -v`)
- **AMPPS** (or local MySQL 8.x server) running on `127.0.0.1:3306`

## 2. Install Dependencies
```bash
cd lostfinder-bangladesh
npm install
```

## 3. Configure `.env`
Copy `.env.example` to `.env` in the project root (`lostfinder-bangladesh/.env`) and set your local values (never commit `.env` to Git):
- `NODE_ENV=development`
- `PORT=3000`
- `DB_CLIENT=mysql`, `DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_USER=root`, `DB_PASSWORD=<your-ampps-mysql-password>`, `DB_NAME=lostfinder_db`
- `SESSION_SECRET=<64-char-hex>` and `DATA_ENCRYPTION_KEY=<distinct-64-char-hex>`
- Optional SMTP variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) — omit for local offline development mode (simulated previews appear in Admin Settings).

## 4. Run Database Migrations & Core Seed
```bash
npm run db:test
npm run migrate
npm run seed
```
Migrations `001` through `009` run safely and idempotently on both MySQL (AMPPS) and SQLite (automated tests).

## 5. Install Local Offline AI Models (One-Time Setup)
```bash
npm run ai:download-models
```
This downloads quantized ONNX weights locally to `storage/ai-models/`:
- `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (Apache-2.0, ~118 MB quantized)
- `Xenova/clip-vit-base-patch32` (MIT, ~151 MB quantized)

The application never downloads models automatically at startup or during user requests.

## 6. Seed Local Examination Dataset (Optional, Non-Production Only)
```bash
npm run demo:seed
npm run demo:status
```
To reset only seeded demo records while preserving all real user data:
```bash
npm run demo:reset
npm run demo:seed
```

## 7. Start the Application
```bash
npm start
```
Open `http://localhost:3000` in your browser.

## 8. Run Verification & Tests
```bash
# Full automated unit, integration, and security test suite (86 tests)
npm test

# Strict offline verification (blocks all external network calls)
node scripts/ai/verify-offline.js
```

## 9. Troubleshooting
- **Port 3000 already in use (`EADDRINUSE`):** Check running Node processes (`Get-NetTCPConnection -LocalPort 3000 -State Listen`) and stop any older `node src/server.js` instance before starting a fresh one, or set `PORT=3005` temporarily.
- **AMPPS MySQL not reachable:** Start MySQL inside the AMPPS control panel and re-run `npm run db:test`.
- **Offline map tiles blank:** OpenStreetMap tiles require internet; LostFinder automatically falls back to a saved location summary panel offline.
