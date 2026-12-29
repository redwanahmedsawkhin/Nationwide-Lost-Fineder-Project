'use strict';

/**
 * Safe CSV cell serializer with strict protection against CSV Formula Injection (DDE/Excel/Calc).
 * Any cell beginning with =, +, -, @, tab, or carriage return is neutralized with a leading apostrophe.
 */
function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '""';
  let str = String(value);
  // Neutralize formula injection prefixes (including after leading whitespace)
  if (/^[\s\t\r]*[=+\-@]/.test(str) || /^[\t\r]/.test(str)) {
    str = `'${str}`;
  }
  str = str.replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
}

function buildCsv(headers, rows) {
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  // UTF-8 BOM ensures Excel opens Bengali Unicode text properly without garbling
  return '\uFEFF' + lines.join('\r\n');
}

module.exports = {
  sanitizeCsvCell,
  buildCsv
};
