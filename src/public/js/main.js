'use strict';

(function () {
  // 0. Bind Light/Dark Theme Toggle Buttons (Desktop & Mobile)
  document.querySelectorAll('.lf-theme-toggle-btn').forEach((btn) => {
    if (window.lfTheme) {
      const cur = window.lfTheme.getResolved();
      const lbl = cur === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
      btn.setAttribute('aria-label', lbl);
      btn.setAttribute('title', lbl);
      btn.setAttribute('aria-pressed', cur === 'dark' ? 'true' : 'false');
    }
    btn.addEventListener('click', () => {
      if (window.lfTheme) {
        const next = window.lfTheme.toggle();
        const lbl = next === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
        document.querySelectorAll('.lf-theme-toggle-btn').forEach((b) => {
          b.setAttribute('aria-label', lbl);
          b.setAttribute('title', lbl);
          b.setAttribute('aria-pressed', next === 'dark' ? 'true' : 'false');
        });
      }
    });
  });

  // 1. Accessible Password Visibility Toggles
  document.querySelectorAll('[data-password-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-password-toggle');
      const input = document.getElementById(targetId);
      if (!input) return;
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(isPassword));
      btn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
      btn.textContent = isPassword ? 'Hide' : 'Show';
    });
  });

  // 2. Dependent Bangladesh Location Dropdowns (Division -> District -> Upazila -> Local Area)
  async function populateSelect(selectEl, url, placeholder, preselectedVal) {
    if (!selectEl) return;
    selectEl.disabled = true;
    selectEl.innerHTML = `<option value="">Loading...</option>`;
    try {
      const res = await fetch(url);
      const json = await res.json();
      const rows = json.data || [];
      selectEl.innerHTML = `<option value="">${placeholder}</option>`;
      for (const item of rows) {
        const opt = document.createElement('option');
        opt.value = String(item.id);
        opt.textContent = item.name_bn ? `${item.name} (${item.name_bn})` : item.name;
        if (item.latitude && item.longitude) {
          opt.dataset.lat = item.latitude;
          opt.dataset.lng = item.longitude;
        }
        if (preselectedVal && String(preselectedVal) === String(item.id)) {
          opt.selected = true;
        }
        selectEl.appendChild(opt);
      }
      selectEl.disabled = false;
    } catch (_) {
      selectEl.innerHTML = `<option value="">${placeholder}</option>`;
      selectEl.disabled = false;
    }
  }

  document.querySelectorAll('[data-bd-location-group]').forEach((group) => {
    const divSel = group.querySelector('[data-loc-division]');
    const distSel = group.querySelector('[data-loc-district]');
    const upaSel = group.querySelector('[data-loc-upazila]');
    const areaSel = group.querySelector('[data-loc-area]');

    if (!divSel || !distSel) return;

    const initDiv = divSel.value || divSel.dataset.selected || '';
    const initDist = distSel.dataset.selected || '';
    const initUpa = upaSel ? (upaSel.dataset.selected || '') : '';
    const initArea = areaSel ? (areaSel.dataset.selected || '') : '';

    const loadAreas = async (upaId, preArea = '') => {
      if (!areaSel) return;
      if (!upaId) {
        areaSel.innerHTML = '<option value="">Select Local Area (Optional)</option>';
        return;
      }
      await populateSelect(areaSel, `/api/v1/locations/local-areas?upazila_id=${encodeURIComponent(upaId)}`, 'Select Local Area (Optional)', preArea);
    };

    const loadUpazilas = async (distId, preUpa = '', preArea = '') => {
      if (!upaSel) return;
      if (!distId) {
        upaSel.innerHTML = '<option value="">All / Select Upazila</option>';
        if (areaSel) areaSel.innerHTML = '<option value="">Select Local Area (Optional)</option>';
        return;
      }
      await populateSelect(upaSel, `/api/v1/locations/upazilas?district_id=${encodeURIComponent(distId)}`, 'Select Upazila / Thana', preUpa);
      if (preUpa) await loadAreas(preUpa, preArea);
    };

    const loadDistricts = async (divId, preDist = '', preUpa = '', preArea = '') => {
      if (!divId) {
        distSel.innerHTML = '<option value="">All / Select District</option>';
        if (upaSel) upaSel.innerHTML = '<option value="">All / Select Upazila</option>';
        if (areaSel) areaSel.innerHTML = '<option value="">Select Local Area (Optional)</option>';
        return;
      }
      await populateSelect(distSel, `/api/v1/locations/districts?division_id=${encodeURIComponent(divId)}`, 'Select District', preDist);
      if (preDist) await loadUpazilas(preDist, preUpa, preArea);
    };

    divSel.addEventListener('change', () => loadDistricts(divSel.value));
    distSel.addEventListener('change', () => {
      loadUpazilas(distSel.value);
      const selOpt = distSel.options[distSel.selectedIndex];
      if (selOpt && selOpt.dataset.lat && selOpt.dataset.lng && window.lfCenterPickerMap) {
        window.lfCenterPickerMap(Number(selOpt.dataset.lat), Number(selOpt.dataset.lng));
      }
    });
    if (upaSel) {
      upaSel.addEventListener('change', () => loadAreas(upaSel.value));
    }

    // Expose helper for AI Assistant to set cascading dropdowns cleanly
    group.lfSetLocations = async ({ division_id, district_id, upazila_id }) => {
      if (division_id) {
        divSel.value = String(division_id);
        await loadDistricts(division_id, district_id || '', upazila_id || '');
      }
    };

    if (initDiv) {
      loadDistricts(initDiv, initDist, initUpa, initArea);
    }
  });

  // 3. Leaflet Map Picker (on Lost / Found forms) & Public Approximate Map (with graceful offline fallback)
  function renderOfflineMapFallback(el, note) {
    if (!el || el.dataset.offlineRendered === '1') return;
    el.dataset.offlineRendered = '1';
    const loc = el.dataset.locationLabel || 'Bangladesh';
    const lat = el.dataset.lat ? Number(el.dataset.lat).toFixed(2) : null;
    const lng = el.dataset.lng ? Number(el.dataset.lng).toFixed(2) : null;
    el.classList.remove('lf-map');
    el.innerHTML = `<div class="p-3 border rounded bg-light small">
      <div class="fw-semibold mb-1"><i class="bi bi-geo-alt-fill text-primary me-1" aria-hidden="true"></i>Saved Location Details (Offline Map Fallback)</div>
      <div class="mb-1">${loc}${lat && lng ? ` &bull; Approx. coordinates: ${lat}, ${lng}` : ''}</div>
      <div class="text-muted">${note || 'Live OpenStreetMap map tiles require an internet connection and are unavailable offline.'}</div>
    </div>`;
  }

  const pickerEl = document.getElementById('lf-location-picker-map');
  if (pickerEl) {
    if (typeof window.L === 'undefined' || !navigator.onLine) {
      renderOfflineMapFallback(pickerEl, 'Live OpenStreetMap tiles are unavailable offline. Use the Division, District, Upazila, and Approximate Location fields above.');
    } else {
      const latInput = document.getElementById('latitude');
      const lngInput = document.getElementById('longitude');
      const initLat = latInput && latInput.value ? Number(latInput.value) : 23.8103;
      const initLng = lngInput && lngInput.value ? Number(lngInput.value) : 90.4125;

      const map = window.L.map(pickerEl).setView([initLat, initLng], 7);
      const tiles = window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      let tileErrs = 0;
      tiles.on('tileerror', () => {
        tileErrs += 1;
        if (tileErrs >= 4) {
          map.remove();
          renderOfflineMapFallback(pickerEl, 'Live OpenStreetMap tiles could not be loaded (offline or blocked). Saved location fields still work normally.');
        }
      });

      let marker = null;
      if (latInput && latInput.value && lngInput && lngInput.value) {
        marker = window.L.marker([initLat, initLng]).addTo(map);
        map.setView([initLat, initLng], 12);
      }

      map.on('click', (e) => {
        const { lat, lng } = e.latlng;
        if (latInput) latInput.value = lat.toFixed(6);
        if (lngInput) lngInput.value = lng.toFixed(6);
        if (marker) marker.setLatLng([lat, lng]);
        else marker = window.L.marker([lat, lng]).addTo(map);
      });

      window.lfCenterPickerMap = (lat, lng) => {
        map.setView([lat, lng], 11);
      };
    }
  }

  const publicMapEl = document.getElementById('lf-public-approx-map');
  if (publicMapEl) {
    const lat = Number(publicMapEl.dataset.lat);
    const lng = Number(publicMapEl.dataset.lng);
    if (typeof window.L === 'undefined' || !navigator.onLine) {
      renderOfflineMapFallback(publicMapEl);
    } else if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
      const map = window.L.map(publicMapEl).setView([lat, lng], 13);
      const tiles = window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      let tileErrs = 0;
      tiles.on('tileerror', () => {
        tileErrs += 1;
        if (tileErrs >= 4) {
          map.remove();
          renderOfflineMapFallback(publicMapEl);
        }
      });
      window.L.circle([lat, lng], {
        color: '#0F9D94',
        fillColor: '#0F9D94',
        fillOpacity: 0.18,
        radius: 900
      }).addTo(map);
    }
  }

  // 4. Native Modal Dialog Triggers + Light-Dismiss Fallback
  document.querySelectorAll('[data-open-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dlg = document.getElementById(btn.getAttribute('data-open-dialog'));
      if (dlg && typeof dlg.showModal === 'function') {
        dlg.showModal();
      }
    });
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
    });
  }

  // 5. Real-time Socket.IO Notification Badge Updates (authenticated users)
  if (document.body.dataset.authenticated === 'true' && typeof window.io === 'function') {
    const badge = document.getElementById('lf-notif-badge');
    if (!window.lfSocket) {
      window.lfSocket = window.io({ transports: ['websocket', 'polling'] });
    }
    window.lfSocket.on('notification:new', () => {
      if (badge) {
        const cur = parseInt(badge.textContent || '0', 10) || 0;
        badge.textContent = String(cur + 1);
        badge.classList.remove('d-none');
      }
    });
  }
  // 6. Live Search Suggestions Autocomplete (uses /api/v1/search/suggestions)
  document.querySelectorAll('input[data-search-suggest]').forEach((input) => {
    const listId = input.getAttribute('list');
    const datalist = listId ? document.getElementById(listId) : null;
    if (!datalist) return;
    let debounceTimer = null;
    input.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      const q = input.value.trim();
      if (q.length < 2) {
        datalist.innerHTML = '';
        return;
      }
      debounceTimer = setTimeout(async () => {
        try {
          const res = await fetch(`/api/v1/search/suggestions?q=${encodeURIComponent(q)}`);
          if (!res.ok) return;
          const data = await res.json();
          datalist.innerHTML = '';
          for (const item of data.suggestions || []) {
            const opt = document.createElement('option');
            opt.value = item.label;
            opt.label = item.category ? `${item.label} (${item.category})` : item.label;
            datalist.appendChild(opt);
          }
        } catch (_) {
          // Non-blocking
        }
      }, 250);
    });
  });

  // 7. Image Upload Preview & Client-Side File Validation (JPG/PNG/WebP/PDF, max 5MB, max 5 files)
  document.querySelectorAll('input[type="file"][data-preview-target]').forEach((input) => {
    const previewEl = document.getElementById(input.dataset.previewTarget);
    const errorEl = input.dataset.errorTarget ? document.getElementById(input.dataset.errorTarget) : null;
    if (!previewEl) return;

    const allowPdf = input.accept && input.accept.includes('application/pdf');
    const maxBytes = 5 * 1024 * 1024;
    const maxCount = 5;

    input.addEventListener('change', () => {
      previewEl.innerHTML = '';
      if (errorEl) {
        errorEl.textContent = '';
        errorEl.classList.add('d-none');
      }

      const files = Array.from(input.files || []);
      if (files.length === 0) return;

      const errors = [];
      if (files.length > maxCount) {
        errors.push(`Maximum ${maxCount} files allowed (you selected ${files.length}).`);
      }

      const allowedMimes = allowPdf
        ? ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
        : ['image/jpeg', 'image/png', 'image/webp'];

      files.slice(0, maxCount).forEach((file) => {
        if (!allowedMimes.includes(file.type)) {
          errors.push(`"${file.name}" has an unsupported format (${file.type || 'unknown'}).`);
          return;
        }
        if (file.size > maxBytes) {
          errors.push(`"${file.name}" exceeds the 5 MB file size limit.`);
          return;
        }

        const item = document.createElement('div');
        item.className = 'lf-upload-preview-item';

        if (file.type.startsWith('image/')) {
          const img = document.createElement('img');
          img.alt = file.name;
          img.src = URL.createObjectURL(file);
          img.onload = () => URL.revokeObjectURL(img.src);
          item.appendChild(img);
        } else {
          const icon = document.createElement('div');
          icon.className = 'py-3 fs-3 text-danger';
          icon.innerHTML = '<i class="bi bi-file-earmark-pdf" aria-hidden="true"></i>';
          item.appendChild(icon);
        }

        const caption = document.createElement('div');
        caption.className = 'lf-upload-preview-name';
        caption.textContent = `${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
        item.appendChild(caption);
        previewEl.appendChild(item);
      });

      if (errors.length > 0 && errorEl) {
        errorEl.textContent = errors.join(' ');
        errorEl.classList.remove('d-none');
      }
    });
  });

  // 8. Quick Found Claim physical possession check (shows clear notice if "No" selected)
  const possessionRadios = document.querySelectorAll('input[data-possession-radio]');
  const noPossessionAlert = document.getElementById('lf-no-possession-alert');
  if (possessionRadios.length > 0 && noPossessionAlert) {
    const syncPossessionNotice = () => {
      const noRadio = document.getElementById('has_item_no');
      const isNo = Boolean(noRadio && noRadio.checked);
      noPossessionAlert.classList.toggle('d-none', !isNo);
    };
    possessionRadios.forEach((r) => r.addEventListener('change', syncPossessionNotice));
    syncPossessionNotice();
  }

  // 9. Safe Submit Loading State Feedback (never disables named submit buttons; resets on BFCache)
  document.querySelectorAll('form[method="POST"], form[method="post"]').forEach((form) => {
    form.addEventListener('submit', () => {
      const btn = form.querySelector('button[type="submit"]:not([formmethod="dialog"]):not([name])');
      if (btn && !btn.disabled && !btn.dataset.noLoading) {
        btn.dataset.origHtml = btn.innerHTML;
        setTimeout(() => {
          btn.disabled = true;
          btn.setAttribute('aria-busy', 'true');
        }, 15);
      }
    });
  });

  window.addEventListener('pageshow', () => {
    document.querySelectorAll('button[type="submit"][aria-busy="true"]').forEach((btn) => {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    });
  });

  // 10. CSP-Safe Dialog Close & Print Triggers
  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dlg = btn.closest('dialog');
      if (dlg && typeof dlg.close === 'function') dlg.close();
    });
  });
  document.querySelectorAll('[data-print-page]').forEach((btn) => {
    btn.addEventListener('click', () => window.print());
  });

  // 11. Three-State Theme Mode Selector (System / Light / Dark on Profile Settings)
  const themeModeSelect = document.querySelector('[data-theme-mode-select]');
  if (themeModeSelect && window.lfTheme) {
    themeModeSelect.value = window.lfTheme.getMode();
    themeModeSelect.addEventListener('change', () => {
      window.lfTheme.setMode(themeModeSelect.value);
    });
  }

  // 12. Accessible Image Gallery Lightbox (Native <dialog closedby="any"> + Keyboard Navigation)
  const lightbox = document.getElementById('lf-image-lightbox');
  const galleryTriggers = Array.from(document.querySelectorAll('[data-lightbox-src]'));
  if (lightbox && galleryTriggers.length > 0) {
    const lbImg = document.getElementById('lf-lightbox-img');
    const lbCaption = document.getElementById('lf-lightbox-caption');
    const lbCounter = document.getElementById('lf-lightbox-counter');
    const lbPrev = document.getElementById('lf-lightbox-prev');
    const lbNext = document.getElementById('lf-lightbox-next');
    let currentIndex = 0;

    const showSlide = (idx) => {
      currentIndex = (idx + galleryTriggers.length) % galleryTriggers.length;
      const item = galleryTriggers[currentIndex];
      if (lbImg) {
        lbImg.src = item.dataset.lightboxSrc;
        lbImg.alt = item.dataset.lightboxAlt || 'Item image';
      }
      if (lbCaption) lbCaption.textContent = item.dataset.lightboxAlt || '';
      if (lbCounter) lbCounter.textContent = `${currentIndex + 1} / ${galleryTriggers.length}`;
      const multi = galleryTriggers.length > 1;
      if (lbPrev) lbPrev.classList.toggle('d-none', !multi);
      if (lbNext) lbNext.classList.toggle('d-none', !multi);
    };

    galleryTriggers.forEach((el, idx) => {
      el.addEventListener('click', () => {
        showSlide(idx);
        if (typeof lightbox.showModal === 'function') lightbox.showModal();
      });
    });

    if (lbPrev) lbPrev.addEventListener('click', () => showSlide(currentIndex - 1));
    if (lbNext) lbNext.addEventListener('click', () => showSlide(currentIndex + 1));
    lightbox.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); showSlide(currentIndex - 1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); showSlide(currentIndex + 1); }
    });
  }

  // 13. Non-Intrusive Keyboard Shortcuts (strictly ignored inside inputs/textareas/selects/contenteditable)
  let pendingG = false;
  let pendingGTimer = null;
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) {
      return;
    }
    if (e.key === '/') {
      e.preventDefault();
      const searchBox = document.querySelector('input[type="search"]');
      if (searchBox) searchBox.focus();
      else window.location.href = '/search';
      return;
    }
    if (e.key === '?') {
      const dlg = document.getElementById('lf-shortcuts-dialog');
      if (dlg && !dlg.open && typeof dlg.showModal === 'function') {
        e.preventDefault();
        dlg.showModal();
      }
      return;
    }
    if (e.key.toLowerCase() === 'g' && !pendingG) {
      pendingG = true;
      clearTimeout(pendingGTimer);
      pendingGTimer = setTimeout(() => { pendingG = false; }, 900);
      return;
    }
    if (pendingG) {
      pendingG = false;
      clearTimeout(pendingGTimer);
      const k = e.key.toLowerCase();
      if (k === 'd') window.location.href = '/dashboard';
      else if (k === 'l') window.location.href = '/items/lost/new';
      else if (k === 'f') window.location.href = '/items/found/new';
      else if (k === 'n') window.location.href = '/notifications';
    }
  });

  // 14. Local-First PWA Service Worker Registration & Online/Offline Indicator
  const offlineBanner = document.getElementById('lf-offline-banner');
  const syncOnlineUi = () => {
    if (offlineBanner) {
      offlineBanner.classList.toggle('d-none', navigator.onLine !== false);
    }
  };
  window.addEventListener('online', syncOnlineUi);
  window.addEventListener('offline', syncOnlineUi);
  syncOnlineUi();

  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }
})();
