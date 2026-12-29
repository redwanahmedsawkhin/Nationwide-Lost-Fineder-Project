'use strict';

const fs = require('fs');
const path = require('path');
const env = require('../config/environment');
const { DEFAULT_BACKUP_DIR } = require('../../scripts/db/mysqlTools');
const { runBackup } = require('../../scripts/db/backup-mysql');
const { verifyBackupFile } = require('../../scripts/db/verify-backup');
const { restoreBackup } = require('../../scripts/db/restore-mysql');

const SAFE_BACKUP_FILENAME = /^[a-zA-Z0-9._-]+\.sql\.gz\.enc$/;

function resolveSafeBackupPath(tier, filename) {
  const safeTier = tier === 'weekly' ? 'weekly' : 'daily';
  const base = path.basename(String(filename || ''));
  if (!SAFE_BACKUP_FILENAME.test(base)) {
    throw new Error('Invalid backup filename.');
  }
  const tierDir = path.resolve(DEFAULT_BACKUP_DIR, safeTier);
  const resolved = path.resolve(tierDir, base);
  if (!resolved.startsWith(tierDir + path.sep)) {
    throw new Error('Path traversal rejected.');
  }
  return resolved;
}

function listBackups() {
  const backups = [];
  for (const tier of ['daily', 'weekly']) {
    const dir = path.join(DEFAULT_BACKUP_DIR, tier);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!SAFE_BACKUP_FILENAME.test(file)) continue;
      const full = path.join(dir, file);
      const stat = fs.statSync(full);
      const metaPath = `${full}.meta.json`;
      let meta = null;
      if (fs.existsSync(metaPath)) {
        try {
          meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        } catch (_) {
          meta = null;
        }
      }
      backups.push({
        tier,
        filename: file,
        sizeBytes: stat.size,
        createdAt: (meta && meta.createdAt) || stat.mtime.toISOString(),
        database: (meta && meta.database) || env.db.database,
        algorithm: (meta && meta.algorithm) || 'aes-256-gcm',
        sha256Prefix: meta && meta.sha256Encrypted ? String(meta.sha256Encrypted).slice(0, 16) : null,
        hasManifest: Boolean(meta)
      });
    }
  }
  backups.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return backups;
}

function getBackupHistory(limit = 30) {
  const logPath = path.join(DEFAULT_BACKUP_DIR, 'backup-history.jsonl');
  if (!fs.existsSync(logPath)) return [];
  try {
    const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    return lines
      .slice(-limit)
      .reverse()
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch (_) {
          return null;
        }
      })
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

async function createEncryptedBackup(tier = 'daily') {
  const safeTier = tier === 'weekly' ? 'weekly' : 'daily';
  return runBackup({
    tier: safeTier,
    database: env.db.database,
    outDir: DEFAULT_BACKUP_DIR
  });
}

function verifyEncryptedBackup(tier, filename) {
  const full = resolveSafeBackupPath(tier, filename);
  const res = verifyBackupFile(full);
  return {
    ok: res.ok,
    filename: path.basename(full),
    tier: tier === 'weekly' ? 'weekly' : 'daily',
    database: res.meta.database,
    createTableCount: res.createTableCount,
    sha256Prefix: String(res.meta.sha256Encrypted || '').slice(0, 16),
    createdAt: res.meta.createdAt
  };
}

/**
 * Safely restores an encrypted backup after verifying integrity and explicit confirmation.
 * Defaults to a disposable verification DB (`lostfinder_restore_verify`) and NEVER overwrites the active DB
 * unless the admin explicitly passes `allowLiveOverwrite = true` with matching confirmation phrase.
 */
async function restoreEncryptedBackup({ tier, filename, targetDb, confirmText, allowLiveOverwrite = false }) {
  const full = resolveSafeBackupPath(tier, filename);
  const cleanTarget = String(targetDb || 'lostfinder_restore_verify').trim();
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(cleanTarget)) {
    throw new Error('Target database name must contain only letters, numbers, and underscores.');
  }
  if (String(confirmText || '').trim() !== 'RESTORE') {
    throw new Error('You must type RESTORE to confirm database restoration.');
  }
  const isLive = cleanTarget.toLowerCase() === String(env.db.database).toLowerCase();
  if (isLive && !allowLiveOverwrite) {
    throw new Error(`Safety block: restoring over active database "${env.db.database}" is disabled by default. Use a separate target database such as "${env.db.database}_restore_verify".`);
  }

  return restoreBackup({
    encFilePath: full,
    targetDb: cleanTarget,
    confirmRestore: true,
    allowLiveOverwrite: isLive ? allowLiveOverwrite : false,
    outDir: DEFAULT_BACKUP_DIR
  });
}

module.exports = {
  listBackups,
  getBackupHistory,
  createEncryptedBackup,
  verifyEncryptedBackup,
  restoreEncryptedBackup,
  resolveSafeBackupPath
};
