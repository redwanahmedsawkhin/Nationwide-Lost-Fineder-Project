'use strict';

/**
 * Verifies an encrypted LostFinder MySQL backup archive without modifying any database.
 * Checks: manifest presence, encrypted SHA-256, AES-256-GCM authentication tag,
 * gzip decompression, plaintext SQL SHA-256, and core schema markers.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {
  DEFAULT_BACKUP_DIR,
  sha256Buffer,
  decryptBackupBuffer,
  sanitizeErrorMessage,
  appendBackupLog,
  parseCliArgs
} = require('./mysqlTools');

function findLatestBackup(baseDir = DEFAULT_BACKUP_DIR) {
  const candidates = [];
  for (const tier of ['daily', 'weekly']) {
    const dir = path.join(baseDir, tier);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.sql.gz.enc')) continue;
      const full = path.join(dir, f);
      candidates.push({ full, mtimeMs: fs.statSync(full).mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.length ? candidates[0].full : null;
}

function verifyBackupFile(encFilePath) {
  if (!encFilePath || !fs.existsSync(encFilePath)) {
    throw new Error(`Backup file not found: ${encFilePath || '(none)'}`);
  }
  const metaPath = `${encFilePath}.meta.json`;
  if (!fs.existsSync(metaPath)) {
    throw new Error(`Integrity manifest missing: ${metaPath}`);
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const encBuf = fs.readFileSync(encFilePath);
  const actualEncHash = sha256Buffer(encBuf);
  if (actualEncHash !== meta.sha256Encrypted) {
    throw new Error('Encrypted backup SHA-256 checksum mismatch (file corrupted or tampered).');
  }

  const gzipBuf = decryptBackupBuffer(encBuf);
  const actualGzipHash = sha256Buffer(gzipBuf);
  if (actualGzipHash !== meta.sha256Gzipped) {
    throw new Error('Compressed payload SHA-256 checksum mismatch.');
  }

  const sqlBuf = zlib.gunzipSync(gzipBuf);
  const actualSqlHash = sha256Buffer(sqlBuf);
  if (actualSqlHash !== meta.sha256Sql) {
    throw new Error('Decompressed SQL SHA-256 checksum mismatch.');
  }

  const sqlText = sqlBuf.toString('utf8');
  const requiredMarkers = ['CREATE TABLE', '`users`', '`lost_reports`', '`found_reports`'];
  const missingMarkers = requiredMarkers.filter((m) => !sqlText.includes(m));
  if (missingMarkers.length > 0) {
    throw new Error(`Backup SQL missing expected schema markers: ${missingMarkers.join(', ')}`);
  }

  const createTableCount = (sqlText.match(/CREATE TABLE\s+/gi) || []).length;

  return {
    ok: true,
    encFilePath,
    meta,
    sqlBuf,
    createTableCount
  };
}

if (require.main === module) {
  const args = parseCliArgs();
  const outDir = path.resolve(args['out-dir'] || DEFAULT_BACKUP_DIR);
  const targetFile = args.file ? path.resolve(args.file) : findLatestBackup(outDir);

  try {
    const res = verifyBackupFile(targetFile);
    appendBackupLog(outDir, {
      operation: 'verify',
      status: 'success',
      filename: res.meta.filename,
      database: res.meta.database,
      createTableCount: res.createTableCount
    });
    console.log(
      `[Verify] PASS | file=${res.encFilePath} | database=${res.meta.database} | tablesInDump=${res.createTableCount} | sha256=${res.meta.sha256Encrypted.slice(0, 16)}...`
    );
    process.exit(0);
  } catch (err) {
    const safeMsg = sanitizeErrorMessage(err.message);
    appendBackupLog(outDir, {
      operation: 'verify',
      status: 'failure',
      filename: targetFile ? path.basename(targetFile) : null,
      error: safeMsg
    });
    console.error('[Verify] FAILED:', safeMsg);
    process.exit(1);
  }
}

module.exports = { verifyBackupFile, findLatestBackup };
