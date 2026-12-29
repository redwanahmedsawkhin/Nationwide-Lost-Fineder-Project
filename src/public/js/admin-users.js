'use strict';

(function () {
  // 1. Live confirmation-word guards (DELETE / DEACTIVATE / RESET)
  document.querySelectorAll('[data-confirm-word]').forEach((input) => {
    const requiredWord = input.dataset.confirmWord;
    const submitBtnId = input.dataset.confirmTarget;
    const submitBtn = submitBtnId ? document.getElementById(submitBtnId) : null;
    if (!submitBtn) return;

    const sync = () => {
      const ok = input.value.trim() === requiredWord;
      submitBtn.disabled = !ok;
    };
    input.addEventListener('input', sync);
    sync();
  });

  // 2. Row Permanent Delete Modal wiring on /admin/users
  const deleteModalEl = document.getElementById('lfDeleteUserModal');
  if (deleteModalEl) {
    const form = document.getElementById('lfDeleteUserForm');
    const nameEl = document.getElementById('lfDeleteUserName');
    const emailEl = document.getElementById('lfDeleteUserEmail');
    const idEl = document.getElementById('lfDeleteUserId');
    const wordInput = document.getElementById('lfDeleteConfirmInput');
    const reasonInput = document.getElementById('lfDeleteReasonInput');
    const passInput = document.getElementById('lfDeleteAdminPassword');
    const submitBtn = document.getElementById('lfDeleteConfirmBtn');

    document.querySelectorAll('[data-delete-user-trigger]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.userId;
        const uname = btn.dataset.userName;
        const uemail = btn.dataset.userEmail;
        if (form) form.action = `/admin/users/${encodeURIComponent(uid)}/delete-permanent`;
        if (nameEl) nameEl.textContent = uname || '—';
        if (emailEl) emailEl.textContent = uemail || '—';
        if (idEl) idEl.textContent = `#${uid}`;
        if (wordInput) wordInput.value = '';
        if (reasonInput) reasonInput.value = '';
        if (passInput) passInput.value = '';
        if (submitBtn) submitBtn.disabled = true;
      });
    });
  }

  // 3. Row Suspend Modal wiring on /admin/users
  const suspendModalEl = document.getElementById('lfSuspendUserModal');
  if (suspendModalEl) {
    const form = document.getElementById('lfSuspendUserForm');
    const titleEl = document.getElementById('lfSuspendUserLabel');
    const reasonInput = document.getElementById('lfSuspendReasonInput');
    const expiryInput = document.getElementById('lfSuspendExpiryInput');

    document.querySelectorAll('[data-suspend-user-trigger]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.userId;
        const uname = btn.dataset.userName;
        if (form) form.action = `/admin/users/${encodeURIComponent(uid)}/suspend`;
        if (titleEl) titleEl.textContent = `${uname} (#${uid})`;
        if (reasonInput) reasonInput.value = '';
        if (expiryInput) expiryInput.value = '';
      });
    });
  }

  // 4. Bulk Selection & Bulk Confirmation Modal on /admin/users
  const selectAll = document.getElementById('lf-select-all-users');
  const rowChecks = Array.from(document.querySelectorAll('.lf-user-row-check'));
  const bulkCountBadge = document.getElementById('lf-bulk-selected-count');
  const bulkActionSelect = document.getElementById('lf-bulk-action-select');
  const bulkOpenBtn = document.getElementById('lf-bulk-open-modal-btn');

  const bulkModalIds = document.getElementById('lfBulkUserIds');
  const bulkModalAction = document.getElementById('lfBulkActionHidden');
  const bulkModalSummary = document.getElementById('lfBulkSummaryText');
  const bulkReasonGroup = document.getElementById('lfBulkReasonGroup');
  const bulkReasonInput = document.getElementById('lfBulkReasonInput');

  function getSelectedIds() {
    return rowChecks.filter((cb) => cb.checked && !cb.disabled).map((cb) => cb.value);
  }

  function refreshBulkUi() {
    const ids = getSelectedIds();
    if (bulkCountBadge) bulkCountBadge.textContent = String(ids.length);
    if (bulkOpenBtn) {
      bulkOpenBtn.disabled = ids.length === 0 || !(bulkActionSelect && bulkActionSelect.value);
    }
    if (selectAll) {
      const enabledChecks = rowChecks.filter((cb) => !cb.disabled);
      selectAll.checked = enabledChecks.length > 0 && ids.length === enabledChecks.length;
      selectAll.indeterminate = ids.length > 0 && ids.length < enabledChecks.length;
    }
  }

  if (selectAll) {
    selectAll.addEventListener('change', () => {
      rowChecks.forEach((cb) => {
        if (!cb.disabled) cb.checked = selectAll.checked;
      });
      refreshBulkUi();
    });
  }

  rowChecks.forEach((cb) => cb.addEventListener('change', refreshBulkUi));
  if (bulkActionSelect) bulkActionSelect.addEventListener('change', refreshBulkUi);

  if (bulkOpenBtn) {
    bulkOpenBtn.addEventListener('click', () => {
      const ids = getSelectedIds();
      const action = bulkActionSelect ? bulkActionSelect.value : '';
      const labels = {
        suspend: 'Suspend',
        reactivate: 'Reactivate',
        resend_verification: 'Resend Verification Email to'
      };
      if (bulkModalIds) bulkModalIds.value = ids.join(',');
      if (bulkModalAction) bulkModalAction.value = action;
      if (bulkModalSummary) {
        bulkModalSummary.textContent = `${labels[action] || action} ${ids.length} selected user account(s). Protected administrator accounts are automatically excluded.`;
      }
      if (bulkReasonGroup && bulkReasonInput) {
        const isSuspend = action === 'suspend';
        bulkReasonGroup.classList.toggle('d-none', !isSuspend);
        bulkReasonInput.required = isSuspend;
        if (!isSuspend) bulkReasonInput.value = '';
      }
    });
  }

  refreshBulkUi();
})();
