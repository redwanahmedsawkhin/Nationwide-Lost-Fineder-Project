'use strict';

const db = require('../config/database');

const CLAIM_TYPES = {
  FOUND_REPORT_CLAIM: 'FOUND_REPORT_CLAIM',
  FOUND_BY_CLAIMANT: 'FOUND_BY_CLAIMANT',
  OWNER_CLAIM: 'OWNER_CLAIM'
};

const DIRECT_CLAIM_TYPES = new Set([
  CLAIM_TYPES.FOUND_BY_CLAIMANT,
  CLAIM_TYPES.OWNER_CLAIM
]);

const ACTIVE_CLAIM_STATUSES = [
  'pending',
  'under_review',
  'more_info_required',
  'accepted',
  'approved',
  'disputed'
];

const CANCELLABLE_STATUSES = new Set([
  'pending',
  'under_review',
  'more_info_required'
]);

const HANDOVER_ELIGIBLE_STATUSES = new Set([
  'accepted',
  'approved'
]);

const TERMINAL_STATUSES = new Set([
  'rejected',
  'cancelled',
  'completed'
]);

/**
 * Strict claim status state machine.
 * Note: transitioning to `completed` is ONLY allowed from dual-party handover confirmation,
 * never from a direct review action.
 */
const VALID_TRANSITIONS = {
  pending: new Set(['under_review', 'more_info_required', 'accepted', 'approved', 'rejected', 'cancelled', 'disputed']),
  under_review: new Set(['more_info_required', 'accepted', 'approved', 'rejected', 'cancelled', 'disputed']),
  more_info_required: new Set(['under_review', 'accepted', 'approved', 'rejected', 'cancelled']),
  disputed: new Set(['under_review', 'approved', 'accepted', 'rejected']),
  accepted: new Set(['completed']),
  approved: new Set(['completed']),
  rejected: new Set([]),
  cancelled: new Set([]),
  completed: new Set([])
};

function canTransition(fromStatus, toStatus) {
  const allowed = VALID_TRANSITIONS[fromStatus];
  return Boolean(allowed && allowed.has(toStatus));
}

function isDirectClaim(claim) {
  return Boolean(claim && DIRECT_CLAIM_TYPES.has(claim.claim_type));
}

function humanClaimType(claimType) {
  switch (claimType) {
    case CLAIM_TYPES.FOUND_BY_CLAIMANT:
      return 'Found by Claimant';
    case CLAIM_TYPES.OWNER_CLAIM:
      return 'Owner Claim';
    case CLAIM_TYPES.FOUND_REPORT_CLAIM:
    default:
      return 'Found Report Claim';
  }
}

/**
 * Resolves the authoritative roles and report linkage for BOTH Found-Report claims
 * and Direct Lost-Report claims (`FOUND_BY_CLAIMANT` / `OWNER_CLAIM`).
 */
function resolveClaimParties(claim) {
  const direct = isDirectClaim(claim) || (!claim.found_report_id && Boolean(claim.lost_report_id));

  if (direct) {
    const reportOwnerId = Number(claim.lost_owner_id || 0);
    const claimantId = Number(claim.claimant_id || 0);
    // For FOUND_BY_CLAIMANT: original Lost Report owner receives the item; claimant is the finder.
    // For OWNER_CLAIM: claimant claims ownership; original Lost Report owner is the other party.
    const handoverOwnerId = claim.claim_type === CLAIM_TYPES.FOUND_BY_CLAIMANT ? reportOwnerId : claimantId;
    const handoverFinderId = claim.claim_type === CLAIM_TYPES.FOUND_BY_CLAIMANT ? claimantId : reportOwnerId;

    return {
      isDirectLostClaim: true,
      reportOwnerId,
      claimantId,
      handoverOwnerId,
      handoverFinderId,
      targetReportType: 'lost',
      targetReportId: Number(claim.lost_report_id),
      targetCaseId: claim.lost_case_id || ''
    };
  }

  const finderId = Number(claim.finder_id || 0);
  const claimantId = Number(claim.claimant_id || 0);
  return {
    isDirectLostClaim: false,
    reportOwnerId: finderId,
    claimantId,
    handoverOwnerId: claimantId,
    handoverFinderId: finderId,
    targetReportType: 'found',
    targetReportId: Number(claim.found_report_id),
    targetCaseId: claim.found_case_id || ''
  };
}

/**
 * Appends an immutable entry to `claim_status_history`.
 * NEVER pass internal_notes into `note` (history notes are shown to participants).
 */
async function recordStatusHistory(txOrDb, { claimId, fromStatus = null, toStatus, changedBy, note = null }) {
  const runner = txOrDb || db;
  await runner.execute(
    `INSERT INTO claim_status_history (claim_id, from_status, to_status, changed_by, note)
     VALUES (?, ?, ?, ?, ?)`,
    [claimId, fromStatus, toStatus, changedBy, note ? String(note).trim().slice(0, 480) : null]
  );
}

module.exports = {
  CLAIM_TYPES,
  DIRECT_CLAIM_TYPES,
  ACTIVE_CLAIM_STATUSES,
  CANCELLABLE_STATUSES,
  HANDOVER_ELIGIBLE_STATUSES,
  TERMINAL_STATUSES,
  VALID_TRANSITIONS,
  canTransition,
  isDirectClaim,
  humanClaimType,
  resolveClaimParties,
  recordStatusHistory
};
