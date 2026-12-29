'use strict';

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

/**
 * Resolves a locally installed Bengali-capable TrueType font if available.
 * Never downloads fonts from the internet at runtime.
 */
function resolveLocalUnicodeFont() {
  const candidates = [
    path.resolve(__dirname, '..', 'assets', 'fonts', 'NotoSansBengali-Regular.ttf'),
    'C:\\Windows\\Fonts\\Nirmala.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansBengali-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
  ];
  for (const fp of candidates) {
    try {
      if (fs.existsSync(fp)) {
        return { path: fp, isTtc: fp.toLowerCase().endsWith('.ttc') };
      }
    } catch (_) { /* ignore */ }
  }
  return null;
}

function createDocument({ title, author = 'LostFinder Bangladesh' }) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    info: {
      Title: title,
      Author: author,
      Creator: 'LostFinder Bangladesh (Local PDF Engine)'
    }
  });

  const unicodeFont = resolveLocalUnicodeFont();
  let primaryFont = 'Helvetica';
  let boldFont = 'Helvetica-Bold';

  if (unicodeFont) {
    try {
      if (unicodeFont.isTtc) {
        doc.registerFont('LFUnicode', unicodeFont.path, 'NirmalaUI');
      } else {
        doc.registerFont('LFUnicode', unicodeFont.path);
      }
      primaryFont = 'LFUnicode';
      boldFont = 'LFUnicode';
    } catch (_) {
      primaryFont = 'Helvetica';
      boldFont = 'Helvetica-Bold';
    }
  }

  return { doc, primaryFont, boldFont, hasBengaliFont: primaryFont === 'LFUnicode' };
}

function pdfToBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

function renderHeader(doc, { primaryFont, boldFont }, title, subtitle) {
  doc.rect(0, 0, doc.page.width, 76).fill('#163A5F');
  doc.fillColor('#FFFFFF').font(boldFont).fontSize(18).text('LostFinder Bangladesh', 48, 20);
  doc.fillColor('#CBD5E1').font(primaryFont).fontSize(10).text(subtitle || 'Nationwide Lost & Found Recovery Platform', 48, 44);
  doc.fillColor('#172033').font(boldFont).fontSize(15).text(title, 48, 96);
  doc.fillColor('#64748B').font(primaryFont).fontSize(9).text(`Generated locally: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`, 48, 118);
  doc.moveTo(48, 134).lineTo(doc.page.width - 48, 134).strokeColor('#E2E8F0').stroke();
  doc.y = 148;
}

function renderFooter(doc, { primaryFont }) {
  doc.moveDown(1.5);
  doc.moveTo(48, doc.y).lineTo(doc.page.width - 48, doc.y).strokeColor('#E2E8F0').stroke();
  doc.moveDown(0.5);
  doc.fillColor('#64748B').font(primaryFont).fontSize(8.5).text(
    'Generated locally by LostFinder Bangladesh. Private evidence, internal moderation notes, and confidential contact details are strictly omitted.',
    { align: 'center' }
  );
}

async function generateAdminAnalyticsPdf({ kpis, categoryChart = [], districtChart = [], dateLabel = 'All Time' }) {
  const ctx = createDocument({ title: 'LostFinder Bangladesh — Admin Analytics Report' });
  const { doc, primaryFont, boldFont } = ctx;

  renderHeader(doc, ctx, `Platform Analytics Summary (${dateLabel})`, 'Administrative Operations & Recovery Intelligence');

  const kpiPairs = [
    ['Total Registered Users', kpis.totalUsers],
    ['Active Users', kpis.activeUsers],
    ['Total Lost Reports', kpis.totalLost],
    ['Total Found Reports', kpis.totalFound],
    ['Open Active Reports', kpis.openActiveReports],
    ['Matched Reports', kpis.matchedReports],
    ['Pending Claims', kpis.pendingClaims],
    ['Accepted Claims', kpis.acceptedClaims],
    ['Rejected Claims', kpis.rejectedClaims],
    ['Completed Recoveries', kpis.totalRecovered],
    ['Recovery Success Rate', `${kpis.recoveryRatePct || 0}%`],
    ['Average Recovery Time', kpis.avgRecoveryHours !== null && kpis.avgRecoveryHours !== undefined ? `${kpis.avgRecoveryHours} hrs` : 'N/A']
  ];

  doc.fillColor('#172033').font(boldFont).fontSize(12).text('Key Platform Metrics');
  doc.moveDown(0.4);
  doc.font(primaryFont).fontSize(10);
  for (const [label, val] of kpiPairs) {
    doc.text(`${label}: ${val}`);
  }

  if (categoryChart.length > 0) {
    doc.moveDown(1);
    doc.font(boldFont).fontSize(12).text('Reports by Category');
    doc.moveDown(0.3);
    doc.font(primaryFont).fontSize(10);
    for (const c of categoryChart) {
      doc.text(`• ${c.name}: Lost ${c.lost_cnt} | Found ${c.found_cnt}`);
    }
  }

  if (districtChart.length > 0) {
    doc.moveDown(1);
    doc.font(boldFont).fontSize(12).text('Top Districts by Report Volume');
    doc.moveDown(0.3);
    doc.font(primaryFont).fontSize(10);
    for (const d of districtChart) {
      doc.text(`• ${d.name}: ${d.total_reports} report(s)`);
    }
  }

  renderFooter(doc, ctx);
  return pdfToBuffer(doc);
}

async function generateReportSummaryPdf({ report, reportType }) {
  const ctx = createDocument({ title: `Report Summary — ${report.case_id}` });
  const { doc, primaryFont, boldFont } = ctx;

  renderHeader(
    doc,
    ctx,
    `${reportType === 'lost' ? 'Lost' : 'Found'} Item Report Summary`,
    `Case Reference: ${report.case_id}`
  );

  doc.fillColor('#172033').font(boldFont).fontSize(13).text(report.item_name || 'Untitled Item');
  doc.moveDown(0.5);
  doc.font(primaryFont).fontSize(10);

  const fields = [
    ['Case ID', report.case_id],
    ['Report Type', reportType === 'lost' ? 'Lost Item' : 'Found Item'],
    ['Status', report.report_status],
    ['Category', report.category_name || 'General'],
    ['Brand / Model', [report.brand, report.model].filter(Boolean).join(' ') || 'Not specified'],
    ['Color', report.color || 'Not specified'],
    ['Approximate Location', [report.approximate_location, report.upazila_name, report.district_name, report.division_name].filter(Boolean).join(', ')],
    ['Event Date', String(report.event_date || report.lost_date || report.found_date || '').slice(0, 10)]
  ];

  for (const [k, v] of fields) {
    doc.font(boldFont).text(`${k}: `, { continued: true }).font(primaryFont).text(String(v || '—'));
  }

  doc.moveDown(0.8);
  doc.font(boldFont).fontSize(11).text('Public Description');
  doc.moveDown(0.2);
  doc.font(primaryFont).fontSize(10).text(report.description || '—');

  if (reportType === 'lost' && report.unique_characteristics) {
    doc.moveDown(0.6);
    doc.font(boldFont).fontSize(11).text('Identifying Characteristics');
    doc.moveDown(0.2);
    doc.font(primaryFont).fontSize(10).text(report.unique_characteristics);
  }

  renderFooter(doc, ctx);
  return pdfToBuffer(doc);
}

async function generateClaimReceiptPdf({ claim }) {
  const ctx = createDocument({ title: `Claim Receipt — ${claim.claim_code}` });
  const { doc, primaryFont, boldFont } = ctx;

  renderHeader(doc, ctx, `Official Claim Receipt — ${claim.claim_code}`, 'Ownership & Quick Found Claim Confirmation');

  doc.fillColor('#172033').font(primaryFont).fontSize(10.5);
  const rows = [
    ['Claim Reference', claim.claim_code],
    ['Claim Type', claim.claim_type || 'FOUND_REPORT_CLAIM'],
    ['Report Reference', claim.target_case_id || claim.found_case_id || claim.lost_case_id || '—'],
    ['Item Name', claim.item_name || '—'],
    ['Claimant', claim.claimant_name || '—'],
    ['Current Status', String(claim.claim_status || '').toUpperCase()],
    ['Submitted At', String(claim.created_at || '').slice(0, 19)]
  ];

  for (const [k, v] of rows) {
    doc.font(boldFont).text(`${k}: `, { continued: true }).font(primaryFont).text(String(v));
    doc.moveDown(0.2);
  }

  doc.moveDown(0.8);
  doc.font(boldFont).fontSize(11).text('Important Verification & Safety Instructions');
  doc.moveDown(0.3);
  doc.font(primaryFont).fontSize(9.5).text(
    '1. This receipt confirms that your claim was recorded on LostFinder Bangladesh. It does not confer automatic ownership.\n' +
    '2. Confidential evidence, private identifying answers, and internal review notes are intentionally excluded from this receipt.\n' +
    '3. If accepted, coordinate handover in a safe public location (campus desk, police helpdesk, or mall security) and confirm dual-party handover inside the platform.'
  );

  renderFooter(doc, ctx);
  return pdfToBuffer(doc);
}

async function generateRecoveryCertificatePdf({ recovery }) {
  const ctx = createDocument({ title: `Recovery Certificate — ${recovery.recovery_code}` });
  const { doc, primaryFont, boldFont } = ctx;

  // Decorative certificate border
  doc.rect(24, 24, doc.page.width - 48, doc.page.height - 48).lineWidth(2).strokeColor('#163A5F').stroke();
  doc.rect(32, 32, doc.page.width - 64, doc.page.height - 64).lineWidth(0.75).strokeColor('#0F9D94').stroke();

  doc.fillColor('#163A5F').font(boldFont).fontSize(22).text('LOSTFINDER BANGLADESH', 48, 66, { align: 'center' });
  doc.fillColor('#0F9D94').font(boldFont).fontSize(15).text('CERTIFICATE OF VERIFIED ITEM RECOVERY', 48, 98, { align: 'center' });
  doc.moveDown(1.5);

  doc.fillColor('#172033').font(primaryFont).fontSize(11).text(
    'This certifies that both parties completed dual-party verification and physical handover confirmation through LostFinder Bangladesh.',
    64,
    140,
    { align: 'center', width: doc.page.width - 128 }
  );

  doc.moveDown(1.5);
  const details = [
    ['Recovery Certificate ID', recovery.recovery_code],
    ['Claim Reference', recovery.claim_code || '—'],
    ['Report Reference', recovery.found_case_id || recovery.lost_case_id || '—'],
    ['Item Category', recovery.category_name || '—'],
    ['District', recovery.district_name || '—'],
    ['Verified Owner', recovery.owner_name || '—'],
    ['Verified Finder / Returning Party', recovery.finder_name || '—'],
    ['Confirmed Recovery Timestamp', String(recovery.recovered_at || '').slice(0, 19)]
  ];

  doc.x = 72;
  for (const [k, v] of details) {
    doc.font(boldFont).fontSize(10.5).text(`${k}: `, { continued: true }).font(primaryFont).text(String(v));
    doc.moveDown(0.35);
  }

  if (recovery.recovery_story) {
    doc.moveDown(0.8);
    doc.font(boldFont).text('Recovery Note:');
    doc.font(primaryFont).text(String(recovery.recovery_story));
  }

  doc.moveDown(2);
  doc.fillColor('#64748B').font(primaryFont).fontSize(9).text(
    'Issued only upon completion of a verified recovery record in the LostFinder Bangladesh database.',
    48,
    doc.page.height - 96,
    { align: 'center', width: doc.page.width - 96 }
  );

  return pdfToBuffer(doc);
}

async function generateUserContributionPdf({ user, summary, recoveries = [] }) {
  const ctx = createDocument({ title: `Contribution Summary — ${user.full_name}` });
  const { doc, primaryFont, boldFont } = ctx;

  renderHeader(doc, ctx, `Community Contribution Summary`, `${user.full_name} • Verified Local Record`);

  doc.fillColor('#172033').font(boldFont).fontSize(11).text(`Total Contribution Score: ${summary.totalPoints} pts`);
  doc.font(primaryFont).fontSize(10).text(`Completed Recoveries: ${recoveries.length}`);
  doc.moveDown(0.8);

  doc.font(boldFont).fontSize(11).text('Earned Badges');
  doc.font(primaryFont).fontSize(10);
  if (summary.badges.length === 0) {
    doc.text('No badges earned yet. Complete verified handovers and recoveries to earn community badges.');
  } else {
    for (const b of summary.badges) {
      doc.text(`• ${b.badge_label} — ${b.reason}`);
    }
  }

  doc.moveDown(0.8);
  doc.font(boldFont).fontSize(11).text('Recent Contribution Events');
  doc.font(primaryFont).fontSize(9.5);
  if (summary.events.length === 0) {
    doc.text('No contribution events recorded yet.');
  } else {
    for (const e of summary.events.slice(0, 15)) {
      doc.text(`• [${String(e.created_at || '').slice(0, 10)}] ${e.points >= 0 ? '+' : ''}${e.points} pts — ${e.description}`);
    }
  }

  renderFooter(doc, ctx);
  return pdfToBuffer(doc);
}

module.exports = {
  resolveLocalUnicodeFont,
  generateAdminAnalyticsPdf,
  generateReportSummaryPdf,
  generateClaimReceiptPdf,
  generateRecoveryCertificatePdf,
  generateUserContributionPdf
};
