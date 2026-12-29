'use strict';

/**
 * Safe Encrypted MySQL Backup Restore Utility.
 * - Requires explicit --target-db=<name> AND --confirm-restore=YES
 * - NEVER overwrites live configured DB_NAME without additional --allow-live-overwrite=I_UNDERSTAND
 * - Verifies SHA-256 & AES-256-GCM integrity BEFORE touching MySQL
 * - Validates restored table count, FK count, and essential table row counts
 */
const path = require('path');
const { spawnSync } = require('child_process');
const mysql = require('mysql2/promise');
const env = require('../../src/config/environment');
const {
  DEFAULT_BACKUP_DIR,
  resolveMysqlBinary,
  sanitizeErrorMessage,
  appendBackupLog,
  parseCliArgs
} = require('./mysqlTools');
const { verifyBackupFile } = require('./verify-backup');

async function restoreBackup({
  encFilePath,
  targetDb,
  confirmRestore = false,
  allowLiveOverwrite = false,
  outDir = DEFAULT_BACKUP_DIR
}) {
  if (!encFilePath) {
    throw new Error('Missing required --file=<path-to-.sql.gz.enc> argument.');
  }
  if (!targetDb || !/^[a-zA-Z0-9_]{1,64}$/.test(targetDb)) {
    throw new Error('Missing or invalid --target-db=<database_name> (alphanumeric & underscore only).');
  }
  if (!confirmRestore) {
    throw new Error('Restore aborted: explicit confirmation required (--confirm-restore=YES).');
  }
  if (targetDb.toLowerCase() === String(env.db.database).toLowerCase() && !allowLiveOverwrite) {
    throw new Error(
      `SAFETY BLOCK: Refusing to overwrite live database "${env.db.database}" without explicit --allow-live-overwrite=I_UNDERSTAND. Restore to a disposable database (e.g. --target-db=lostfinder_restore_test) first.`
    );
  }

  // 1. Verify backup checksum & AES-256-GCM integrity before touching MySQL
  const verified = verifyBackupFile(path.resolve(encFilePath));
  const mysqlBin = resolveMysqlBinary('mysql');

  // 2. Ensure target database exists safely
  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password
  });
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${targetDb}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await conn.end();
  }

  // 3. Pipe decrypted SQL into mysql CLI via stdin (credentials via MYSQL_PWD only)
  const childEnv = { ...process.env };
  if (env.db.password) {
    childEnv.MYSQL_PWD = env.db.password;
  }

  const restoreRes = spawnSync(
    mysqlBin,
    [
      `--host=${env.db.host}`,
      `--port=${env.db.port}`,
      `--user=${env.db.user}`,
      '--default-character-set=utf8mb4',
      targetDb
    ],
    {
      env: childEnv,
      input: verified.sqlBuf,
      maxBuffer: 256 * 1024 * 1024
    }
  );

  if (restoreRes.error) throw restoreRes.error;
  if (restoreRes.status !== 0) {
    throw new Error(`mysql restore failed (exit ${restoreRes.status}): ${sanitizeErrorMessage(restoreRes.stderr)}`);
  }

  // 4. Verify restored table counts, FK relationships, and core entity counts
  const verifyConn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: targetDb
  });
  let summary;
  try {
    const [tables] = await verifyConn.query(
      'SELECT COUNT(*) AS cnt FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
      [targetDb]
    );
    const [fks] = await verifyConn.query(
      'SELECT COUNT(*) AS cnt FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ?',
      [targetDb]
    );
    const coreTables = ['users', 'roles', 'categories', 'divisions', 'districts', 'lost_reports', 'found_reports', 'claims', 'audit_logs'];
    const rowCounts = {};
    for (const tbl of coreTables) {
      const [rows] = await verifyConn.query(`SELECT COUNT(*) AS c FROM \`${tbl}\``);
      rowCounts[tbl] = Number(rows[0].c);
    }
    summary = {
      targetDb,
      tableCount: Number(tables[0].cnt),
      foreignKeyCount: Number(fks[0].cnt),
      rowCounts
    };
  } finally {
    await verifyConn.end();
  }

  appendBackupLog(outDir, {
    operation: 'restore',
    status: 'success',
    filename: verified.meta.filename,
    targetDb,
    tableCount: summary.tableCount,
    foreignKeyCount: summary.foreignKeyCount
  });

  return { ok: true, verified: verified.meta, summary };
}

if (require.main === module) {
  const args = parseCliArgs();
  restoreBackup({
    encFilePath: args.file,
    targetDb: args['target-db'],
    confirmRestore: args['confirm-restore'] === 'YES',
    allowLiveOverwrite: args['allow-live-overwrite'] === 'I_UNDERSTAND',
    outDir: args['out-dir'] || DEFAULT_BACKUP_DIR
  })
    .then((res) => {
      console.log(
        `[Restore] SUCCESS | targetDb=${res.summary.targetDb} | tables=${res.summary.tableCount} | foreignKeys=${res.summary.foreignKeyCount}`
      );
      console.log('[Restore] Core row counts:', JSON.stringify(res.summary.rowCounts));
      process.exit(0);
    })
    .catch((err) => {
      const safeMsg = sanitizeErrorMessage(err.message);
      appendBackupLog(args['out-dir'] || DEFAULT_BACKUP_DIR, {
        operation: 'restore',
        status: 'failure',
        targetDb: args['target-db'] || null,
        error: safeMsg
      });
      console.error('[Restore] FAILED:', safeMsg);
      process.exit(1);
    });
}

module.exports = { restoreBackup };
