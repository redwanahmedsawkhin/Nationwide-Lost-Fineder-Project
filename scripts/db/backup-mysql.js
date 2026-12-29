'use strict';

/**
 * Automated Compressed & Encrypted MySQL Backup Utility (Windows AMPPS & Linux).
 * - Uses mysqldump --single-transaction --quick --routines --triggers
 * - Passes DB password via MYSQL_PWD env (never CLI args, never hardcoded)
 * - Compresses with gzip + encrypts with AES-256-GCM
 * - Writes SHA-256 integrity manifest (.meta.json)
 * - Enforces retention: daily=14 days, weekly=8 weeks (56 days)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const env = require('../../src/config/environment');
const {
  DEFAULT_BACKUP_DIR,
  resolveMysqlBinary,
  sha256Buffer,
  encryptBackupBuffer,
  sanitizeErrorMessage,
  appendBackupLog,
  parseCliArgs
} = require('./mysqlTools');

function formatStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}_${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function pruneExpiredBackups(tierDir, retentionDays) {
  if (!fs.existsSync(tierDir)) return 0;
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let pruned = 0;

  for (const name of fs.readdirSync(tierDir)) {
    if (!name.endsWith('.sql.gz.enc')) continue;
    const full = path.join(tierDir, name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs < cutoffMs) {
      try {
        fs.unlinkSync(full);
        const metaPath = `${full}.meta.json`;
        if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
        pruned += 1;
      } catch (_) {
        // ignore
      }
    }
  }
  return pruned;
}

function runMysqlDump({ mysqldumpBin, database }) {
  const baseArgs = [
    `--host=${env.db.host}`,
    `--port=${env.db.port}`,
    `--user=${env.db.user}`,
    '--single-transaction',
    '--quick',
    '--routines',
    '--triggers',
    '--hex-blob',
    '--default-character-set=utf8mb4'
  ];

  // Pass password ONLY via MYSQL_PWD in child environment (never in process args)
  const childEnv = { ...process.env };
  if (env.db.password) {
    childEnv.MYSQL_PWD = env.db.password;
  }

  let res = spawnSync(mysqldumpBin, [...baseArgs, '--set-gtid-purged=OFF', database], {
    env: childEnv,
    maxBuffer: 256 * 1024 * 1024
  });

  // Fallback for MariaDB / older mysqldump versions that do not accept --set-gtid-purged
  if (res.status !== 0 && /unknown variable.*set-gtid-purged/i.test(String(res.stderr || ''))) {
    res = spawnSync(mysqldumpBin, [...baseArgs, database], {
      env: childEnv,
      maxBuffer: 256 * 1024 * 1024
    });
  }

  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`mysqldump failed (exit ${res.status}): ${sanitizeErrorMessage(res.stderr)}`);
  }

  const sqlBuf = Buffer.isBuffer(res.stdout) ? res.stdout : Buffer.from(res.stdout || '', 'utf8');
  if (sqlBuf.length < 100) {
    throw new Error('mysqldump produced an unexpectedly empty dump.');
  }
  return sqlBuf;
}

async function runBackup(options = {}) {
  const tier = options.tier === 'weekly' ? 'weekly' : 'daily';
  const database = String(options.database || env.db.database).trim();
  const outDir = path.resolve(options.outDir || DEFAULT_BACKUP_DIR);
  const dailyRetentionDays = parseInt(process.env.BACKUP_DAILY_RETENTION_DAYS || '14', 10) || 14;
  const weeklyRetentionDays = parseInt(process.env.BACKUP_WEEKLY_RETENTION_DAYS || '56', 10) || 56;

  if (!/^[a-zA-Z0-9_]{1,64}$/.test(database)) {
    throw new Error(`Invalid database name: ${database}`);
  }

  try {
    const mysqldumpBin = resolveMysqlBinary('mysqldump');
    const sqlBuf = runMysqlDump({ mysqldumpBin, database });
    const gzipBuf = zlib.gzipSync(sqlBuf, { level: 9 });
    const encBuf = encryptBackupBuffer(gzipBuf);

    const tierDir = path.join(outDir, tier);
    fs.mkdirSync(tierDir, { recursive: true });

    const baseName = `${database}_${tier}_${formatStamp()}`;
    const encPath = path.join(tierDir, `${baseName}.sql.gz.enc`);
    const metaPath = `${encPath}.meta.json`;

    fs.writeFileSync(encPath, encBuf, { mode: 0o600 });

    const meta = {
      version: 1,
      database,
      tier,
      createdAt: new Date().toISOString(),
      filename: path.basename(encPath),
      algorithm: 'aes-256-gcm',
      compression: 'gzip',
      bytesSql: sqlBuf.length,
      bytesGzipped: gzipBuf.length,
      bytesEncrypted: encBuf.length,
      sha256Sql: sha256Buffer(sqlBuf),
      sha256Gzipped: sha256Buffer(gzipBuf),
      sha256Encrypted: sha256Buffer(encBuf)
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), { mode: 0o600 });

    const retentionDays = tier === 'weekly' ? weeklyRetentionDays : dailyRetentionDays;
    const prunedCount = pruneExpiredBackups(tierDir, retentionDays);

    appendBackupLog(outDir, {
      operation: 'backup',
      status: 'success',
      tier,
      database,
      filename: meta.filename,
      bytesSql: meta.bytesSql,
      bytesEncrypted: meta.bytesEncrypted,
      sha256Encrypted: meta.sha256Encrypted,
      prunedCount
    });

    return { ok: true, encPath, metaPath, meta, prunedCount };
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err.message);
    appendBackupLog(outDir, {
      operation: 'backup',
      status: 'failure',
      tier,
      database,
      error: safeMsg
    });
    throw new Error(safeMsg);
  }
}

if (require.main === module) {
  const args = parseCliArgs();
  runBackup({
    tier: args.tier || 'daily',
    database: args.database,
    outDir: args['out-dir']
  })
    .then((res) => {
      console.log(
        `[Backup] SUCCESS | tier=${res.meta.tier} | file=${res.encPath} | sql=${res.meta.bytesSql}B | encrypted=${res.meta.bytesEncrypted}B | sha256=${res.meta.sha256Encrypted.slice(0, 16)}... | pruned=${res.prunedCount}`
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error('[Backup] FAILED:', err.message);
      process.exit(1);
    });
}

module.exports = { runBackup, pruneExpiredBackups };
