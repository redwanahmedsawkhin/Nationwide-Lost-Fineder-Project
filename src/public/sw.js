'use strict';

/**
 * LostFinder Bangladesh — Local-First PWA Service Worker
 *
 * Security Rules:
 * - Caches ONLY non-sensitive static assets and the static /offline fallback page.
 * - NEVER caches authenticated pages, private evidence, API responses, session cookies, or form POSTs.
 * - Ensures zero stale private data can ever leak on shared computers.
 */
const CACHE_NAME = 'lf-bd-static-v1';
const STATIC_ASSETS = [
  '/offline',
  '/css/main.css',
  '/js/theme-init.js',
  '/js/main.js',
  '/js/drafts.js',
  '/manifest.webmanifest',
  '/icons/icon-192.svg'
];

const NEVER_CACHE_PREFIXES = [
  '/auth',
  '/dashboard',
  '/profile',
  '/claims',
  '/chat',
  '/admin',
  '/notifications',
  '/matches',
  '/saved',
  '/recoveries',
  '/files/private',
  '/api/'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Strictly bypass cache for any authenticated, private, or API route
  if (NEVER_CACHE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    if (req.mode === 'navigate') {
      event.respondWith(
        fetch(req).catch(() => caches.match('/offline'))
      );
    }
    return;
  }

  // Static CSS/JS/icons: cache-first with background refresh
  if (
    url.pathname.startsWith('/css/') ||
    url.pathname.startsWith('/js/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req).then((resp) => {
          if (resp && resp.status === 200 && resp.type === 'basic') {
            const clone = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
          }
          return resp;
        }).catch(() => cached);
        return cached || netFetch;
      })
    );
    return;
  }

  // Public HTML navigations: network-first with clean /offline fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/offline'))
    );
  }
});
