'use strict';

/**
 * Local Browser Draft Saving for Lost & Found Report Forms (IndexedDB with safe fallback).
 *
 * Security & Privacy:
 * - Strictly whitelists ONLY non-sensitive public form fields.
 * - NEVER stores CSRF tokens, passwords, serial numbers, IMEI, hidden verification details, or answers.
 * - Clearly informs the user that drafts are stored locally on the current browser/device only.
 */
(function () {
  const DB_NAME = 'lostfinder_local_drafts_v1';
  const STORE_NAME = 'drafts';

  const SAFE_DRAFT_FIELDS = [
    'item_name',
    'category_id',
    'brand',
    'model',
    'color',
    'description',
    'unique_characteristics',
    'division_id',
    'district_id',
    'upazila_id',
    'approximate_location',
    'lost_date',
    'lost_time',
    'found_date',
    'found_time'
  ];

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB unavailable'));
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveDraft(key, payload) {
    const record = { id: key, savedAt: new Date().toISOString(), fields: payload };
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      try {
        window.localStorage.setItem(`lf_draft_${key}`, JSON.stringify(record));
      } catch (_e) { /* ignore */ }
    }
  }

  async function loadDraft(key) {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      try {
        const raw = window.localStorage.getItem(`lf_draft_${key}`);
        return raw ? JSON.parse(raw) : null;
      } catch (_e) {
        return null;
      }
    }
  }

  async function deleteDraft(key) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) { /* ignore */ }
    try {
      window.localStorage.removeItem(`lf_draft_${key}`);
    } catch (_) { /* ignore */ }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const form = document.querySelector('form[data-draft-form]');
    if (!form) return;

    const draftKey = form.getAttribute('data-draft-form');
    const banner = document.getElementById('lf-draft-banner');
    const statusText = document.getElementById('lf-draft-status');
    const restoreBtn = document.getElementById('lf-draft-restore');
    const discardBtn = document.getElementById('lf-draft-discard');

    const collectSafeFields = () => {
      const out = {};
      let hasAny = false;
      for (const name of SAFE_DRAFT_FIELDS) {
        const el = form.elements[name];
        if (!el) continue;
        const val = String(el.value || '').trim();
        if (val) {
          out[name] = val;
          hasAny = true;
        }
      }
      return hasAny ? out : null;
    };

    const existing = await loadDraft(draftKey);
    if (existing && existing.fields && Object.keys(existing.fields).length > 0 && banner) {
      banner.classList.remove('d-none');
      if (statusText) {
        statusText.textContent = `Unfinished draft saved locally on this browser (${new Date(existing.savedAt).toLocaleString()}).`;
      }
      if (restoreBtn) {
        restoreBtn.addEventListener('click', () => {
          for (const name of SAFE_DRAFT_FIELDS) {
            if (existing.fields[name] !== undefined && form.elements[name]) {
              form.elements[name].value = existing.fields[name];
              form.elements[name].dispatchEvent(new Event('change', { bubbles: true }));
            }
          }
          if (statusText) {
            statusText.textContent = 'Local draft restored. Review fields before submitting.';
          }
          restoreBtn.classList.add('d-none');
        });
      }
      if (discardBtn) {
        discardBtn.addEventListener('click', async () => {
          await deleteDraft(draftKey);
          banner.classList.add('d-none');
        });
      }
    }

    let timer = null;
    const scheduleSave = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const fields = collectSafeFields();
        if (fields) {
          await saveDraft(draftKey, fields);
          if (statusText && banner) {
            banner.classList.remove('d-none');
            statusText.textContent = 'Draft auto-saved locally on this browser (private fields excluded).';
            if (restoreBtn) restoreBtn.classList.add('d-none');
            if (discardBtn) {
              discardBtn.onclick = async () => {
                await deleteDraft(draftKey);
                banner.classList.add('d-none');
              };
            }
          }
        }
      }, 900);
    };

    for (const name of SAFE_DRAFT_FIELDS) {
      const el = form.elements[name];
      if (el) {
        el.addEventListener('input', scheduleSave);
        el.addEventListener('change', scheduleSave);
      }
    }

    form.addEventListener('submit', () => {
      deleteDraft(draftKey);
    });
  });
})();
