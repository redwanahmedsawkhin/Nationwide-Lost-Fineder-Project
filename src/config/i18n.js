'use strict';

/**
 * Local Bilingual Dictionary (English & Bengali) for LostFinder Bangladesh UI chrome.
 * User-submitted report titles, descriptions, and chat messages are NEVER translated automatically.
 */
const TRANSLATIONS = {
  en: {
    'nav.home': 'Home',
    'nav.lost': 'Lost Items',
    'nav.found': 'Found Items',
    'nav.search': 'Search',
    'nav.how_it_works': 'How It Works',
    'nav.report_lost': 'Report Lost',
    'nav.report_found': 'Report Found',
    'nav.login': 'Login',
    'nav.register': 'Register',
    'nav.dashboard': 'Dashboard',
    'nav.matches': 'Potential Matches',
    'nav.claims': 'Ownership Claims',
    'nav.messages': 'Secure Messages',
    'nav.saved': 'Saved Watchlist',
    'nav.profile': 'Profile Settings',
    'nav.logout': 'Log Out',
    'nav.admin': 'Admin',
    'nav.notifications': 'Notifications',
    'nav.skip': 'Skip to main content',
    'hero.tagline': 'Lost Something? Let\'s Find It Together.',
    'hero.cta_lost': 'Report Lost Item',
    'hero.cta_found': 'Report Found Item',
    'hero.search_placeholder': 'Search in Bengali, English, or Banglish (e.g., কালো মোবাইল, black wallet, kalo bag)...',
    'hero.search_btn': 'Search',
    'btn.save_item': 'Save to Watchlist',
    'btn.saved_item': 'Saved in Watchlist',
    'btn.print_qr': 'QR Code & Print',
    'btn.shortcuts': 'Shortcuts',
    'status.offline': 'Offline mode — local server required for database actions',
    'status.online': 'Back online',
    'profile.title': 'Profile, Preferences & Contribution History',
    'profile.completeness': 'Profile Completeness',
    'profile.language_theme': 'Language & Appearance',
    'profile.notifications': 'Notification Preferences',
    'profile.contributions': 'Contribution Score & Badges',
    'profile.saved': 'Saved Watchlist',
    'dashboard.title': 'My Dashboard',
    'dashboard.recommendations': 'Suggested Relevant Reports',
    'dashboard.saved': 'Saved Watchlist',
    'footer.tagline': 'Nationwide AI-Assisted Lost & Found Recovery Platform for Bangladesh.'
  },
  bn: {
    'nav.home': 'হোম',
    'nav.lost': 'হারানো জিনিস',
    'nav.found': 'পাওয়া জিনিস',
    'nav.search': 'অনুসন্ধান',
    'nav.how_it_works': 'কিভাবে কাজ করে',
    'nav.report_lost': 'হারানো রিপোর্ট',
    'nav.report_found': 'পাওয়া রিপোর্ট',
    'nav.login': 'লগইন',
    'nav.register': 'নিবন্ধন',
    'nav.dashboard': 'ড্যাশবোর্ড',
    'nav.matches': 'সম্ভাব্য মিল',
    'nav.claims': 'মালিকানা দাবি',
    'nav.messages': 'নিরাপদ বার্তা',
    'nav.saved': 'সংরক্ষিত তালিকা',
    'nav.profile': 'প্রোফাইল ও সেটিংস',
    'nav.logout': 'লগ আউট',
    'nav.admin': 'অ্যাডমিন',
    'nav.notifications': 'বিজ্ঞপ্তি',
    'nav.skip': 'মূল বিষয়বস্তুতে যান',
    'hero.tagline': 'কিছু হারিয়েছে? চলুন একসাথে খুঁজে বের করি।',
    'hero.cta_lost': 'হারানো জিনিস রিপোর্ট করুন',
    'hero.cta_found': 'পাওয়া জিনিস রিপোর্ট করুন',
    'hero.search_placeholder': 'বাংলা, ইংরেজি বা বাংলিশে খুঁজুন (যেমন: কালো মোবাইল, black wallet, kalo bag)...',
    'hero.search_btn': 'খুঁজুন',
    'btn.save_item': 'তালিকায় সংরক্ষণ করুন',
    'btn.saved_item': 'তালিকায় সংরক্ষিত',
    'btn.print_qr': 'কিউআর কোড ও প্রিন্ট',
    'btn.shortcuts': 'শর্টকাট',
    'status.offline': 'অফলাইন মোড — ডেটাবেস কার্যক্রমের জন্য লোকাল সার্ভার প্রয়োজন',
    'status.online': 'আবার অনলাইনে যুক্ত হয়েছে',
    'profile.title': 'প্রোফাইল, পছন্দ ও অবদান ইতিহাস',
    'profile.completeness': 'প্রোফাইল সম্পূর্ণতা',
    'profile.language_theme': 'ভাষা ও থিম সেটিংস',
    'profile.notifications': 'বিজ্ঞপ্তি পছন্দসমূহ',
    'profile.contributions': 'অবদান স্কোর ও ব্যাজ',
    'profile.saved': 'সংরক্ষিত তালিকা',
    'dashboard.title': 'আমার ড্যাশবোর্ড',
    'dashboard.recommendations': 'আপনার জন্য প্রাসঙ্গিক রিপোর্ট',
    'dashboard.saved': 'সংরক্ষিত তালিকা',
    'footer.tagline': 'বাংলাদেশের জন্য এআই-সহায়তাযুক্ত হারানো ও প্রাপ্তি পুনরুদ্ধার প্ল্যাটফর্ম।'
  }
};

function parseCookie(header, name) {
  if (!header) return null;
  const parts = String(header).split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function resolveLang(req) {
  const cookieLang = parseCookie(req.headers && req.headers.cookie, 'lf_lang');
  if (cookieLang === 'bn' || cookieLang === 'en') return cookieLang;
  if (req.session && (req.session.lang === 'bn' || req.session.lang === 'en')) return req.session.lang;
  if (req.user && (req.user.preferred_language === 'bn' || req.user.preferred_language === 'en')) return req.user.preferred_language;
  return 'en';
}

function translate(lang, key, fallback = '') {
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
  return dict[key] || TRANSLATIONS.en[key] || fallback || key;
}

function attachI18n(req, res, next) {
  const lang = resolveLang(req);
  req.lang = lang;
  res.locals.lang = lang;
  res.locals.t = (key, fallback) => translate(lang, key, fallback);
  return next();
}

module.exports = {
  TRANSLATIONS,
  translate,
  resolveLang,
  attachI18n
};
