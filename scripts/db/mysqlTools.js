'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const env = require('../../src/config/environment');

const BACKUP_MAGIC = Buffer.from('LFBK01', 'ascii'); // 6-byte format header
const DEFAULT_BACKUP_DIR = path.resolve(env.rootDir, process.env.BACKUP_DIR || 'backups');

function getBackupEncryptionKey() {
  const raw = String(process.env.BACKUP_ENCRYPTION_KEY || env.encryption.keyHex || '').trim();
  if (!raw) {
    throw new Error('Missing BACKUP_ENCRYPTION_KEY or DATA_ENCRYPTION_KEY in environment.');
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  if (env.isProd) {
    throw new Error('BACKUP_ENCRYPTION_KEY / DATA_ENCRYPTION_KEY must be a 64-character hex string in production.');
  }
  return crypto.createHash('sha256').update(raw).digest();
}

function resolveMysqlBinary(toolName) {
  const exe = process.platform === 'win32' ? `${toolName}.exe` : toolName;

  // 1. Explicit MYSQL_BIN_DIR override
  if (process.env.MYSQL_BIN_DIR) {
    const candidate = path.join(process.env.MYSQL_BIN_DIR, exe);
    if (fs.existsSync(candidate)) return candidate;
  }

  // 2. System PATH check
  const checkCmd = process.platform === 'win32' ? 'where' : 'which';
  const foundOnPath = spawnSync(checkCmd, [toolName], { encoding: 'utf8' });
  if (foundOnPath.status === 0 && foundOnPath.stdout) {
    const first = foundOnPath.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  }

  // 3. Standard AMPPS / MySQL / MariaDB installation directories
  const searchDirs = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Ampps\\mysql\\bin',
        'C:\\Ampps\\mysql\\bin',
        'C:\\Program Files (x86)\\Ampps\\mysql\\bin',
        'D:\\Ampps\\mysql\\bin',
        'C:\\xampp\\mysql\\bin',
        'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin',
        'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin'
      ]
    : ['/usr/bin', '/usr/local/bin', '/usr/local/mysql/bin', '/opt/homebrew/bin'];

  for (const dir of searchDirs) {
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate)) return candidate;
  }

  throw new Error(
    `Could not locate "${toolName}" binary. Add MySQL bin directory to PATH or set MYSQL_BIN_DIR in .env (e.g. C:\\Program Files\\Ampps\\mysql\\bin).`
  );
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function encryptBackupBuffer(plainBuffer) {
  const key = getBackupEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([BACKUP_MAGIC, iv, authTag, encrypted]);
}

function decryptBackupBuffer(encBuffer) {
  if (!Buffer.isBuffer(encBuffer) || encBuffer.length < 35) {
    throw new Error('Encrypted backup file is truncated or invalid.');
  }
  const magic = encBuffer.subarray(0, 6);
  if (!magic.equals(BACKUP_MAGIC)) {
    throw new Error('Invalid backup envelope header (expected LFBK01).');
  }
  const iv = encBuffer.subarray(6, 18);
  const authTag = encBuffer.subarray(18, 34);
  const ciphertext = encBuffer.subarray(34);
  const key = getBackupEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function sanitizeErrorMessage(msg) {
  let text = String(msg || 'Unknown error');
  for (const secret of [env.db.password, process.env.BACKUP_ENCRYPTION_KEY, env.encryption.keyHex]) {
    if (secret && String(secret).length >= 3) {
      text = text.split(String(secret)).join('[REDACTED]');
    }
  }
  return text.slice(0, 500);
}

function appendBackupLog(outDir, entry) {
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const logPath = path.join(outDir, 'backup-history.jsonl');
    const safeEntry = {
      timestamp: new Date().toISOString(),
      ...entry
    };
    fs.appendFileSync(logPath, `${JSON.stringify(safeEntry)}\n`, 'utf8');
  } catch (_) {
    // Non-fatal logging error
  }
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (const token of argv) {
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        args[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        args[token.slice(2)] = true;
      }
    }
  }
  return args;
}

module.exports = {
  DEFAULT_BACKUP_DIR,
  resolveMysqlBinary,
  getBackupEncryptionKey,
  sha256Buffer,
  encryptBackupBuffer,
  decryptBackupBuffer,
  sanitizeErrorMessage,
  appendBackupLog,
  parseCliArgs
};
