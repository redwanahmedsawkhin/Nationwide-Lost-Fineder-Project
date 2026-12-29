'use strict';

const CONTROL_CHAR_REGEX = /[\r\n\x00-\x1f\x7f]/;
const DANGEROUS_SCHEME_REGEX = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\\\)/i;

/**
 * Centralized safe redirect validator (CWE-601 prevention).
 * Permits ONLY safe local application-relative paths (e.g. "/dashboard", "/claims/12?tab=1").
 * Rejects external domains, protocol-relative URLs ("//evil.example"), backslash tricks,
 * CRLF injection, encoded bypasses, dangerous schemes (javascript:, data:), and optional auth loops.
 */
function sanitizeRedirectUrl(rawUrl, fallback = '/', options = {}) {
  const { disallowAuthLoops = false } = options;
  const safeFallback =
    typeof fallback === 'string' && fallback.startsWith('/') && !fallback.startsWith('//')
      ? fallback
      : '/';

  if (typeof rawUrl !== 'string') return safeFallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return safeFallback;
  if (CONTROL_CHAR_REGEX.test(trimmed)) return safeFallback;
  if (trimmed.includes('\\')) return safeFallback;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return safeFallback;
  if (DANGEROUS_SCHEME_REGEX.test(trimmed)) return safeFallback;

  // Iteratively decode percent-encoding to block encoded bypasses (%2f%2fevil.example, %5c, %0d%0a, etc.)
  let decoded = trimmed;
  for (let i = 0; i < 3; i++) {
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch (_) {
      return safeFallback;
    }
    if (CONTROL_CHAR_REGEX.test(next) || next.includes('\\')) return safeFallback;
    if (next === decoded) break;
    decoded = next;
  }

  const decodedTrimmed = decoded.trim();
  if (!decodedTrimmed.startsWith('/') || decodedTrimmed.startsWith('//')) return safeFallback;
  if (DANGEROUS_SCHEME_REGEX.test(decodedTrimmed)) return safeFallback;

  // Guard against authority/scheme smuggling in decoded path before query/hash (e.g. "/https://evil" or "/@evil")
  const pathPart = decodedTrimmed.split(/[?#]/)[0];
  if (pathPart.includes('://') || pathPart.startsWith('/@')) return safeFallback;

  try {
    const parsed = new URL(trimmed, 'http://local.invalid');
    if (parsed.origin !== 'http://local.invalid') return safeFallback;
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return safeFallback;
    if (CONTROL_CHAR_REGEX.test(parsed.pathname + parsed.search + parsed.hash)) return safeFallback;

    if (disallowAuthLoops && parsed.pathname.startsWith('/auth/')) {
      return safeFallback;
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch (_) {
    return safeFallback;
  }
}

module.exports = {
  sanitizeRedirectUrl
};
