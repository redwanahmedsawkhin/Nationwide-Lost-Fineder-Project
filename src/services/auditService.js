'use strict';

const db = require('../config/database');

async function logAudit({
  actorId = null,
  action,
  entityType,
  entityId = null,
  req = null,
  reason = null,
  status = 'success',
  details = null
}) {
  try {
    const ipAddress = req ? (req.ip || req.headers['x-forwarded-for'] || null) : null;
    const userAgent = req ? String(req.headers['user-agent'] || '').slice(0, 250) : null;
    const detailsJson = details ? JSON.stringify(details) : null;
    const safeReason = reason ? String(reason).trim().slice(0, 500) : null;
    const safeStatus = status === 'failure' || status === 'failed' ? 'failure' : 'success';

    await db.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, ip_address, user_agent, details_json, reason, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actorId, action, entityType, entityId, ipAddress, userAgent, detailsJson, safeReason, safeStatus]
    );
  } catch (err) {
    // Audit logging should not crash user requests, but log loudly for visibility
    console.error('[AuditLog] Failed to record audit log:', err.message);
  }
}

module.exports = { logAudit };
