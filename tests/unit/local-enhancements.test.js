'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const smartSearch = require('../../src/services/smartSearchService');
const csvExport = require('../../src/services/csvExportService');
const qrCodeService = require('../../src/services/qrCodeService');
const pdfExport = require('../../src/services/pdfExportService');
const imageProcessing = require('../../src/services/imageProcessingService');
const i18n = require('../../src/config/i18n');

test('Smart Search: Bengali, English, Banglish, and typo-tolerant ranking work locally', () => {
  const sampleReport = {
    case_id: 'LF-BD-2026-900001',
    item_name: 'কালো Samsung Galaxy S24 ফোন',
    brand: 'Samsung',
    model: 'Galaxy S24',
    color: 'কালো',
    category_name: 'Mobile Phones',
    description: 'ধানমন্ডি লেকের কাছে আমার কালো স্যামসাং মোবাইল হারিয়ে গেছে।',
    approximate_location: 'Dhanmondi Lake',
    district_name: 'Dhaka',
    division_name: 'Dhaka'
  };
  const unrelatedReport = {
    case_id: 'LF-BD-2026-900008',
    item_name: 'Red Commuter Bicycle',
    brand: 'Duranta',
    color: 'Red',
    category_name: 'Bicycles',
    description: 'Found a red bicycle near Rajshahi University gate.',
    approximate_location: 'Rajshahi University',
    district_name: 'Rajshahi',
    division_name: 'Rajshahi'
  };

  for (const query of ['কালো মোবাইল', 'Black Samsung phone', 'kalo mobile', 'samsng galxy']) {
    const qInfo = smartSearch.analyzeSearchQuery(query);
    const hitScore = smartSearch.scoreReportRelevance(sampleReport, qInfo);
    const missScore = smartSearch.scoreReportRelevance(unrelatedReport, qInfo);
    assert.ok(hitScore > missScore && hitScore >= 30, `Query "${query}" should rank Samsung phone (${hitScore}) above bicycle (${missScore})`);
  }
});

test('CSV Export: neutralizes formula injection payloads (=, +, -, @, whitespace-prefixed) and preserves Bengali UTF-8', () => {
  const csv = csvExport.buildCsv(
    ['Name', 'Payload', 'Bangla'],
    [
      ['=HYPERLINK("http://evil")', '+1+1', 'কালো মোবাইল'],
      ['-2+3', '@SUM(A1:A2)', '  =CMD|\' /C calc\'!A0']
    ]
  );
  assert.ok(csv.startsWith('\uFEFF'), 'CSV should start with UTF-8 BOM for Bengali Excel support');
  assert.match(csv, /"'=HYPERLINK/);
  assert.match(csv, /"'\+1\+1"/);
  assert.match(csv, /"'-2\+3"/);
  assert.match(csv, /"'@SUM\(A1:A2\)"/);
  assert.match(csv, /"'  =CMD/);
  assert.match(csv, /কালো মোবাইল/);
});

test('QR Code Service: generates valid local SVG and DataURL and rejects invalid URLs', async () => {
  const svg = await qrCodeService.generateReportQrSvg('http://localhost:3000/lost/42');
  assert.match(svg, /<svg[\s\S]*<\/svg>/i);

  const dataUrl = await qrCodeService.generateReportQrDataUrl('http://localhost:3000/found/10');
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));

  await assert.rejects(() => qrCodeService.generateReportQrSvg('javascript:alert(1)'), /Invalid public URL/i);
});

test('PDF Export Service: generates valid local PDFs for Analytics, Report Summary (with Bengali), Claim Receipt & Recovery Certificate', async () => {
  const analyticsPdf = await pdfExport.generateAdminAnalyticsPdf({
    kpis: { totalUsers: 12, activeUsers: 11, totalLost: 20, totalFound: 15, openActiveReports: 25, matchedReports: 8, pendingClaims: 2, acceptedClaims: 3, rejectedClaims: 1, totalRecovered: 2, recoveryRatePct: 5.7, avgRecoveryHours: 14.5 },
    categoryChart: [{ name: 'Mobile Phones', lost_cnt: 6, found_cnt: 5 }],
    districtChart: [{ name: 'Dhaka', total_reports: 18 }],
    dateLabel: 'Last 30 Days'
  });
  assert.equal(analyticsPdf.slice(0, 5).toString('ascii'), '%PDF-');

  const reportPdf = await pdfExport.generateReportSummaryPdf({
    reportType: 'lost',
    report: {
      case_id: 'LF-BD-2026-900001',
      item_name: 'কালো Samsung Galaxy S24 ফোন',
      report_status: 'published',
      category_name: 'Mobile Phones',
      brand: 'Samsung',
      color: 'Black',
      approximate_location: 'Dhanmondi Lake',
      district_name: 'Dhaka',
      division_name: 'Dhaka',
      event_date: '2026-12-20',
      description: 'ধানমন্ডি লেকের কাছে হারিয়ে গেছে।'
    }
  });
  assert.equal(reportPdf.slice(0, 5).toString('ascii'), '%PDF-');

  const receiptPdf = await pdfExport.generateClaimReceiptPdf({
    claim: { claim_code: 'CLM-2026-900001', claim_type: 'FOUND_BY_CLAIMANT', target_case_id: 'LF-BD-2026-900013', item_name: 'Anker Earbuds', claimant_name: 'Sajid Rahman', claim_status: 'pending', created_at: '2026-12-26 10:00:00' }
  });
  assert.equal(receiptPdf.slice(0, 5).toString('ascii'), '%PDF-');

  const certPdf = await pdfExport.generateRecoveryCertificatePdf({
    recovery: { recovery_code: 'REC-2026-0001', claim_code: 'CLM-2026-900001', found_case_id: 'LF-BD-2026-900002', category_name: 'Mobile Phones', district_name: 'Dhaka', owner_name: 'Tanvir Ahmed', finder_name: 'Mahmudul Hasan', recovered_at: '2026-12-27 12:00:00' }
  });
  assert.equal(certPdf.slice(0, 5).toString('ascii'), '%PDF-');
});

test('Local Image Processing: resizes oversized JPEG, strips EXIF, and creates thumbnail locally', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-img-proc-'));
  const imgPath = path.join(tmpDir, 'oversized.jpg');
  try {
    await sharp({
      create: { width: 2000, height: 1200, channels: 3, background: { r: 30, g: 90, b: 140 } }
    })
      .withMetadata({ exif: { IFD0: { Make: 'TestCameraSecretGPS' } } })
      .jpeg({ quality: 92 })
      .toFile(imgPath);

    const res = await imageProcessing.processUploadedPublicImage(imgPath, 'image/jpeg');
    assert.equal(res.processed, true);
    assert.equal(res.exifStripped, true);
    assert.ok(res.width <= 1600, `Expected resized width <= 1600, got ${res.width}`);
    assert.ok(res.thumbnailFilename, 'Expected thumbnail filename');
    assert.ok(fs.existsSync(path.join(tmpDir, res.thumbnailFilename)), 'Thumbnail file must exist');

    const afterMeta = await sharp(imgPath).metadata();
    assert.equal(afterMeta.exif, undefined, 'EXIF metadata must be stripped');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('i18n Bilingual Dictionary: translates UI keys to English and Bengali accurately', () => {
  assert.equal(i18n.translate('en', 'nav.lost'), 'Lost Items');
  assert.equal(i18n.translate('bn', 'nav.lost'), 'হারানো জিনিস');
  assert.equal(i18n.translate('bn', 'hero.tagline'), 'কিছু হারিয়েছে? চলুন একসাথে খুঁজে বের করি।');
});
