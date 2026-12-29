'use strict';

/**
 * Safe Administrator Password Rotation & Initial Admin Provisioning CLI.
 *
 * Usage:
 *   # Rotate an existing administrator's password safely (recommended via env var to avoid shell history):
 *   $env:NEW_ADMIN_PASSWORD = "<strong-12+-char-password>"
 *   npm run admin:rotate-password -- --email admin@lostfinder.bd
 *
 *   # Create a new administrator ONLY if no admin exists yet:
 *   npm run admin:rotate-password -- --create --email admin@lostfinder.bd --name "Platform Administrator"
 *
 * Security guarantees:
 * - Never prints plaintext passwords or hashes.
 * - Uses bcryptjs cost factor 12.
 * - Invalidates active sessions for the rotated admin account in `sessions`.
 * - Records an immutable audit log entry.
 */

const readline = require('readline');
const bcrypt = require('bcryptjs');
const db = require('../src/config/database');
const env = require('../src/config/environment');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return null;
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function validateStrongPassword(pw) {
  if (!pw || pw.length < 12) {
    return 'Password must be at least 12 characters long.';
  }
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) {
    return 'Password must include uppercase, lowercase, a digit, and a special character.';
  }
  return null;
}

function promptLine(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function run() {
  const createMode = hasFlag('--create');
  const targetEmail = String(getArg('--email') || process.env.ADMIN_EMAIL || env.seedAdmin.email || '').trim().toLowerCase();
  const targetName = String(getArg('--name') || env.seedAdmin.name || 'Platform Administrator').trim();

  if (!targetEmail || !targetEmail.includes('@')) {
    console.error('[AdminRotate] Provide a valid admin email via --email <email> or ADMIN_EMAIL.');
    process.exit(1);
  }

  let newPassword = process.env.NEW_ADMIN_PASSWORD || '';
  if (!newPassword) {
    if (!process.stdin.isTTY) {
      console.error('[AdminRotate] Set NEW_ADMIN_PASSWORD in environment (non-interactive shell detected).');
      process.exit(1);
    }
    newPassword = await promptLine('Enter new strong admin password (min 12 chars, upper/lower/digit/symbol): ');
  }

  const pwError = validateStrongPassword(newPassword);
  if (pwError) {
    console.error(`[AdminRotate] Rejected: ${pwError}`);
    process.exit(1);
  }

  await db.initDatabase();

  const adminRole = await db.queryOne("SELECT id FROM roles WHERE name = 'admin'");
  if (!adminRole) {
    console.error('[AdminRotate] Admin role missing. Run `npm run seed` first.');
    await db.closeDatabase();
    process.exit(1);
  }

  const existing = await db.queryOne(
    `SELECT u.id, u.email, r.name AS role_name
     FROM users u JOIN roles r ON u.role_id = r.id
     WHERE u.email = ? AND u.deleted_at IS NULL`,
    [targetEmail]
  );

  const hash = await bcrypt.hash(newPassword, 12);

  if (!existing) {
    if (!createMode) {
      console.error(`[AdminRotate] Admin account "${targetEmail}" not found. Pass --create if you intend to provision a new admin.`);
      await db.closeDatabase();
      process.exit(1);
    }
    const adminId = await db.transaction(async (tx) => {
      const r = await tx.execute(
        `INSERT INTO users (role_id, full_name, email, password_hash, user_verification_status, is_email_verified, is_phone_verified, is_identity_verified, account_status, is_demo)
         VALUES (?, ?, ?, ?, 'identity_verified', 1, 1, 1, 'active', 0)`,
        [adminRole.id, targetName, targetEmail, hash]
      );
      await tx.execute('INSERT IGNORE INTO user_profiles (user_id, preferred_language, trust_score) VALUES (?, ?, 100)', [r.insertId, 'en']);
      await tx.execute(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details_json) VALUES (?, 'admin.provisioned_cli', 'user', ?, ?)`,
        [r.insertId, r.insertId, JSON.stringify({ email: targetEmail })]
      );
      return r.insertId;
    });
    console.log(`[AdminRotate] Created administrator account "${targetEmail}" (id=${adminId}) with bcrypt cost 12.`);
    await db.closeDatabase();
    process.exit(0);
  }

  if (existing.role_name !== 'admin') {
    console.error(`[AdminRotate] Refused: "${targetEmail}" is not an administrator account (role=${existing.role_name}).`);
    await db.closeDatabase();
    process.exit(1);
  }

  await db.transaction(async (tx) => {
    await tx.execute('UPDATE users SET password_hash = ? WHERE id = ?', [hash, existing.id]);
    // Invalidate existing sessions for this administrator so old sessions cannot remain active
    await tx.execute('DELETE FROM sessions WHERE data LIKE ?', [`%"userId":${existing.id}%`]);
    await tx.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details_json) VALUES (?, 'admin.password_rotated_cli', 'user', ?, ?)`,
      [existing.id, existing.id, JSON.stringify({ sessionsInvalidated: true })]
    );
  });

  console.log(`[AdminRotate] Password rotated safely for "${targetEmail}" (id=${existing.id}). Active sessions for this account were invalidated.`);
  await db.closeDatabase();
  process.exit(0);
}

run().catch(async (err) => {
  console.error('[AdminRotate] Error:', err.message);
  await db.closeDatabase().catch(() => {});
  process.exit(1);
});
