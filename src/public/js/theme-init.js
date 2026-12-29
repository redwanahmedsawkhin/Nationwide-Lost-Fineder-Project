'use strict';

(function () {
  var STORAGE_KEY = 'lf-color-scheme';
  var mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function getStored() {
    try {
      var val = window.localStorage.getItem(STORAGE_KEY);
      return val === 'dark' || val === 'light' ? val : null;
    } catch (_) {
      return null;
    }
  }

  function getSystemScheme() {
    return mql && mql.matches ? 'dark' : 'light';
  }

  function resolveScheme(stored) {
    return stored || getSystemScheme();
  }

  function applyScheme(stored) {
    var resolved = resolveScheme(stored);
    var root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    root.setAttribute('data-bs-theme', resolved);

    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', stored || 'light dark');
    }

    var toggleBtn = document.getElementById('lf-theme-toggle');
    if (toggleBtn) {
      var nextLabel = resolved === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      toggleBtn.setAttribute('aria-label', nextLabel);
      toggleBtn.setAttribute('title', nextLabel);
      toggleBtn.setAttribute('aria-pressed', resolved === 'dark' ? 'true' : 'false');
    }

    try {
      window.dispatchEvent(new CustomEvent('lf:themechange', { detail: { theme: resolved, stored: stored } }));
    } catch (_) {
      // ignore
    }
    return resolved;
  }

  // Apply immediately before first paint to prevent FOUC
  applyScheme(getStored());

  // React to OS theme changes when following system default
  if (mql) {
    var onSystemChange = function () {
      if (!getStored()) {
        applyScheme(null);
      }
    };
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onSystemChange);
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(onSystemChange);
    }
  }

  // Sync across tabs
  window.addEventListener('storage', function (e) {
    if (e.key === STORAGE_KEY) {
      applyScheme(getStored());
    }
  });

  window.lfTheme = {
    getStored: getStored,
    getMode: function () {
      return getStored() || 'system';
    },
    getResolved: function () {
      return resolveScheme(getStored());
    },
    setMode: function (mode) {
      try {
        if (mode === 'light' || mode === 'dark') {
          window.localStorage.setItem(STORAGE_KEY, mode);
          return applyScheme(mode);
        }
        window.localStorage.removeItem(STORAGE_KEY);
        return applyScheme(null);
      } catch (_) {
        return applyScheme(mode === 'light' || mode === 'dark' ? mode : null);
      }
    },
    toggle: function () {
      var current = resolveScheme(getStored());
      var target = current === 'dark' ? 'light' : 'dark';
      var system = getSystemScheme();
      try {
        if (target === system) {
          window.localStorage.removeItem(STORAGE_KEY);
          return applyScheme(null);
        }
        window.localStorage.setItem(STORAGE_KEY, target);
        return applyScheme(target);
      } catch (_) {
        return applyScheme(target);
      }
    }
  };
})();
