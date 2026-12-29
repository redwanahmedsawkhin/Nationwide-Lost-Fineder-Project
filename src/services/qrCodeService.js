'use strict';

const QRCode = require('qrcode');

/**
 * Generates a local SVG QR code pointing strictly to a public report URL.
 * Never embeds private user data, claim IDs, or private evidence URLs.
 */
async function generateReportQrSvg(publicUrl) {
  const url = String(publicUrl || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(url)) {
    throw new Error('Invalid public URL for QR code generation.');
  }
  return QRCode.toString(url, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 240,
    color: {
      dark: '#163A5F',
      light: '#FFFFFF'
    }
  });
}

async function generateReportQrDataUrl(publicUrl) {
  const url = String(publicUrl || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(url)) {
    throw new Error('Invalid public URL for QR code generation.');
  }
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 240
  });
}

module.exports = {
  generateReportQrSvg,
  generateReportQrDataUrl
};
