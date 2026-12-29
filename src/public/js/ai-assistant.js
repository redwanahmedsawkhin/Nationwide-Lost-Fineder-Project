'use strict';

(function () {
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  const csrfToken = csrfMeta ? csrfMeta.getAttribute('content') : '';

  // 1. AI Smart Report Assistant
  const aiBtn = document.getElementById('lf-ai-extract-btn');
  const aiInput = document.getElementById('lf-ai-input');
  const aiStatus = document.getElementById('lf-ai-status');

  if (aiBtn && aiInput) {
    aiBtn.addEventListener('click', async () => {
      const text = aiInput.value.trim();
      if (text.length < 6) {
        if (aiStatus) {
          aiStatus.className = 'alert alert-warning mt-2 py-2 small';
          aiStatus.textContent = 'Please type a short sentence describing what you lost or found, where, and when.';
          aiStatus.classList.remove('d-none');
        }
        return;
      }

      aiBtn.disabled = true;
      aiBtn.textContent = 'Analyzing...';
      try {
        const res = await fetch('/api/v1/ai/parse-report', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken
          },
          body: JSON.stringify({ text })
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'AI extraction failed.');
        }

        const ext = data.extracted || {};
        const setVal = (id, val) => {
          const el = document.getElementById(id);
          if (el && val !== null && val !== undefined && String(val).trim() !== '') {
            el.value = String(val);
          }
        };

        setVal('item_name', ext.item_name);
        setVal('category_id', ext.category_id);
        setVal('brand', ext.brand);
        setVal('model', ext.model);
        setVal('color', ext.color);
        setVal('approximate_location', ext.approximate_location);
        setVal('lost_date', ext.event_date);
        setVal('found_date', ext.event_date);
        setVal('lost_time', ext.event_time);
        setVal('found_time', ext.event_time);

        const descEl = document.getElementById('description');
        if (descEl && !descEl.value.trim()) {
          descEl.value = text;
        }

        const locGroup = document.querySelector('[data-bd-location-group]');
        if (locGroup && typeof locGroup.lfSetLocations === 'function' && ext.division_id) {
          await locGroup.lfSetLocations({
            division_id: ext.division_id,
            district_id: ext.district_id,
            upazila_id: ext.upazila_id
          });
        }

        if (aiStatus) {
          const filled = Object.entries(ext)
            .filter(([k, v]) => v && !k.endsWith('_id') && k !== 'report_type')
            .map(([k]) => k.replace(/_/g, ' '));
          aiStatus.className = 'alert alert-success mt-2 py-2 small';
          aiStatus.textContent = filled.length > 0
            ? `Extracted fields (${filled.join(', ')}) via ${data.provider}. Please carefully review and confirm every field before submitting.`
            : 'No structured fields could be confidently extracted. Please enter the details manually.';
          aiStatus.classList.remove('d-none');
        }
      } catch (err) {
        if (aiStatus) {
          aiStatus.className = 'alert alert-warning mt-2 py-2 small';
          aiStatus.textContent = `${err.message} You can fill out the form manually below.`;
          aiStatus.classList.remove('d-none');
        }
      } finally {
        aiBtn.disabled = false;
        aiBtn.innerHTML = '<i class="bi bi-stars me-1" aria-hidden="true"></i> Extract Details';
      }
    });
  }

  // 2. Live Privacy / Sensitive Information Scanner on Public Description
  const descField = document.getElementById('description');
  const piiAlert = document.getElementById('lf-pii-warning');

  if (descField && piiAlert) {
    let timer = null;
    descField.addEventListener('blur', () => runCheck());
    descField.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(runCheck, 500);
    });

    async function runCheck() {
      const text = descField.value.trim();
      if (text.length < 6) {
        piiAlert.classList.add('d-none');
        return;
      }
      try {
        const res = await fetch('/api/v1/ai/check-privacy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken
          },
          body: JSON.stringify({ text })
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.hasSensitiveData && data.findings.length > 0) {
          piiAlert.innerHTML = '';
          const title = document.createElement('strong');
          title.textContent = 'Privacy Warning: ';
          piiAlert.appendChild(title);
          const msg = document.createTextNode(
            data.findings.map((f) => `${f.label} — ${f.advice}`).join(' ')
          );
          piiAlert.appendChild(msg);
          piiAlert.classList.remove('d-none');
        } else {
          piiAlert.classList.add('d-none');
        }
      } catch (_) {
        // Non-blocking
      }
    }
  }

  // 3. Local AI Category Suggestion (NEVER silently overrides user selection)
  const itemNameField = document.getElementById('item_name');
  const brandField = document.getElementById('brand');
  const categorySelect = document.getElementById('category_id');
  const catSuggestBox = document.getElementById('lf-category-suggestion');

  if (itemNameField && categorySelect && catSuggestBox) {
    let catTimer = null;
    let userManuallySelectedCategory = Boolean(categorySelect.value);

    categorySelect.addEventListener('change', () => {
      userManuallySelectedCategory = Boolean(categorySelect.value);
    });

    const schedulePredict = () => {
      clearTimeout(catTimer);
      catTimer = setTimeout(runCategoryPredict, 550);
    };

    itemNameField.addEventListener('input', schedulePredict);
    if (brandField) brandField.addEventListener('input', schedulePredict);
    if (descField) descField.addEventListener('input', schedulePredict);

    async function runCategoryPredict() {
      const itemName = itemNameField.value.trim();
      const brand = brandField ? brandField.value.trim() : '';
      const description = descField ? descField.value.trim() : '';
      if ((itemName + description).length < 4) {
        catSuggestBox.classList.add('d-none');
        return;
      }

      try {
        const res = await fetch('/api/v1/ai/predict-category', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken
          },
          body: JSON.stringify({ item_name: itemName, brand, description })
        });
        if (!res.ok) return;
        const data = await res.json();
        const sug = data.suggestedCategory;
        if (!sug || !sug.id) {
          catSuggestBox.classList.add('d-none');
          return;
        }

        // If already selected to same category, hide chip quietly
        if (String(categorySelect.value) === String(sug.id)) {
          catSuggestBox.classList.add('d-none');
          return;
        }

        catSuggestBox.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.className = 'd-flex flex-wrap align-items-center justify-content-between gap-2 p-2 rounded border bg-body-tertiary';
        const label = document.createElement('span');
        const pct = Math.round((data.confidence || 0) * 100);
        label.textContent = `Suggested category: ${sug.name}${sug.name_bn ? ` (${sug.name_bn})` : ''} — ${pct}% match`;
        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'btn btn-outline-primary btn-sm py-0 px-2';
        applyBtn.textContent = userManuallySelectedCategory ? 'Switch to Suggestion' : 'Apply Suggestion';
        applyBtn.addEventListener('click', () => {
          categorySelect.value = String(sug.id);
          userManuallySelectedCategory = true;
          catSuggestBox.classList.add('d-none');
        });
        wrap.appendChild(label);
        wrap.appendChild(applyBtn);
        catSuggestBox.appendChild(wrap);
        catSuggestBox.classList.remove('d-none');
      } catch (_) {
        // Non-blocking fallback
      }
    }
  }
})();
