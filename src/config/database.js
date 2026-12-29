'use strict';

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('./environment');

let activeClient = null; // 'mysql' | 'sqlite'
let mysqlPool = null;
let sqliteDb = null;
let initPromise = null;

function buildMysqlSslConfig(dbCfg = env.db) {
  if (!dbCfg.ssl) return undefined;
  const sslConfig = {
    rejectUnauthorized: dbCfg.sslRejectUnauthorized !== false
  };
  if (dbCfg.sslCa) {
    sslConfig.ca = dbCfg.sslCa;
  }
  return sslConfig;
}

function sanitizeDbError(err) {
  const raw = String((err && err.message) || err || 'Database error');
  let safe = raw;
  for (const secret of [env.db.password, process.env.DATABASE_URL, process.env.MYSQL_URL]) {
    if (secret && String(secret).length >= 3) {
      safe = safe.split(String(secret)).join('[REDACTED]');
    }
  }
  return safe.slice(0, 320);
}

function validateIdentifier(name) {
  if (!/^[a-zA-Z0-9_]+$/.test(String(name || ''))) {
    throw new Error(`Invalid database identifier: ${name}`);
  }
  return name;
}

function normalizeParams(params = []) {
  return params.map((v) => {
    if (v === undefined) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Date) return v.toISOString().slice(0, 19).replace('T', ' ');
    return v;
  });
}

function adaptSqlForSqlite(sql) {
  return sql
    .replace(/\bNOW\(\)/gi, 'CURRENT_TIMESTAMP')
    .replace(/\bCURDATE\(\)/gi, "DATE('now')")
    .replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, 'INSERT OR IGNORE INTO');
}

function runSqliteStatement(dbInstance, sql, params = []) {
  const adapted = adaptSqlForSqlite(sql).trim();
  const normalized = normalizeParams(params);
  const upper = adapted.toUpperCase();
  const isSelect =
    upper.startsWith('SELECT') ||
    upper.startsWith('PRAGMA') ||
    upper.startsWith('WITH') ||
    upper.startsWith('EXPLAIN');

  const stmt = dbInstance.prepare(adapted);
  if (isSelect) {
    const rows = stmt.all(...normalized);
    const plainRows = rows.map((row) => ({ ...row }));
    return [plainRows, []];
  }

  const info = stmt.run(...normalized);
  return [{
    insertId: Number(info.lastInsertRowid || 0),
    affectedRows: Number(info.changes || 0)
  }, []];
}

function initSqlite(customPath) {
  const { DatabaseSync } = require('node:sqlite');
  const dbPath = customPath || env.db.sqlitePath;
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA foreign_keys = ON;');
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA busy_timeout = 5000;');
  activeClient = 'sqlite';
  return sqliteDb;
}

/**
 * Safely creates the target MySQL database if it does not already exist.
 * NEVER drops or resets an existing database.
 */
async function ensureMysqlDatabaseExists(dbName = env.db.database) {
  const safeName = validateIdentifier(dbName);
  const ssl = buildMysqlSslConfig(env.db);
  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    connectTimeout: env.db.connectTimeoutMs,
    ...(ssl ? { ssl } : {})
  });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await conn.end();
  }
}

async function initDatabaseInternal(options = {}) {
  if (activeClient && !options.forceReinit) {
    return activeClient;
  }

  if (options.forceReinit) {
    await closeDatabase();
  }

  const requested = (options.client || env.db.client || 'mysql').toLowerCase();
  const targetDbName = options.database || env.db.database;

  if (requested === 'sqlite') {
    if (env.isProd || env.isServerless) {
      throw new Error('SQLite database adapter is disabled in production/serverless environments. Configure a cloud MySQL database.');
    }
    initSqlite(options.sqlitePath);
    return activeClient;
  }

  const ssl = buildMysqlSslConfig(env.db);

  try {
    if (options.ensureDatabase && !env.isServerless) {
      await ensureMysqlDatabaseExists(targetDbName);
    }

    mysqlPool = mysql.createPool({
      host: env.db.host,
      port: env.db.port,
      database: targetDbName,
      user: env.db.user,
      password: env.db.password,
      waitForConnections: true,
      connectionLimit: env.db.connectionLimit,
      queueLimit: 0,
      connectTimeout: env.db.connectTimeoutMs,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      timezone: 'Z',
      dateStrings: true,
      ...(ssl ? { ssl } : {})
    });
    const conn = await mysqlPool.getConnection();
    await conn.ping();
    conn.release();
    activeClient = 'mysql';
    return activeClient;
  } catch (err) {
    // If database itself does not exist yet on local/VPS MySQL, attempt safe create once
    if (err.code === 'ER_BAD_DB_ERROR' && !env.isServerless && !options._retriedCreate) {
      try {
        await ensureMysqlDatabaseExists(targetDbName);
        return initDatabaseInternal({ ...options, ensureDatabase: false, _retriedCreate: true, forceReinit: true });
      } catch (_) {
        // fall through to normal error handling
      }
    }

    if (mysqlPool) {
      await mysqlPool.end().catch(() => {});
      mysqlPool = null;
    }

    if (!env.isProd && !env.isServerless && env.db.autoFallback && options.allowFallback !== false) {
      if (!env.isTest) {
        console.warn(`[DB] MySQL unavailable (${err.code || sanitizeDbError(err)}). Falling back to relational SQLite dev adapter at ${env.db.sqlitePath}`);
      }
      initSqlite(options.sqlitePath);
      return activeClient;
    }
    throw err;
  }
}

async function initDatabase(options = {}) {
  if (activeClient && !options.forceReinit) {
    return activeClient;
  }
  if (!options.forceReinit && initPromise) {
    return initPromise;
  }
  const promise = initDatabaseInternal(options);
  if (!options.forceReinit) {
    initPromise = promise;
  }
  try {
    return await promise;
  } finally {
    if (initPromise === promise) {
      initPromise = null;
    }
  }
}

async function query(sql, params = []) {
  if (!activeClient) {
    await initDatabase();
  }
  if (activeClient === 'mysql') {
    const [rows, fields] = await mysqlPool.execute(sql, normalizeParams(params));
    return [rows, fields];
  }
  return runSqliteStatement(sqliteDb, sql, params);
}

async function queryOne(sql, params = []) {
  const [rows] = await query(sql, params);
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function execute(sql, params = []) {
  const [result] = await query(sql, params);
  return result;
}

async function execRaw(sql, options = {}) {
  const { ignoreDuplicateSchemaErrors = false } = options;
  if (!activeClient) {
    await initDatabase();
  }
  if (activeClient === 'mysql') {
    const conn = await mysqlPool.getConnection();
    try {
      const cleaned = sql
        .replace(/--[^\n]*/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '');
      const statements = cleaned
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const stmt of statements) {
        try {
          await conn.query(stmt);
        } catch (err) {
          if (
            ignoreDuplicateSchemaErrors &&
            (err.code === 'ER_DUP_FIELDNAME' || err.code === 'ER_DUP_KEYNAME' || err.errno === 1060 || err.errno === 1061)
          ) {
            continue;
          }
          throw err;
        }
      }
    } finally {
      conn.release();
    }
    return;
  }
  sqliteDb.exec(sql);
}

async function transaction(callback) {
  if (!activeClient) {
    await initDatabase();
  }
  if (activeClient === 'mysql') {
    const conn = await mysqlPool.getConnection();
    await conn.beginTransaction();
    const tx = {
      query: async (sql, params = []) => conn.execute(sql, normalizeParams(params)),
      queryOne: async (sql, params = []) => {
        const [rows] = await conn.execute(sql, normalizeParams(params));
        return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
      },
      execute: async (sql, params = []) => {
        const [res] = await conn.execute(sql, normalizeParams(params));
        return res;
      }
    };
    try {
      const result = await callback(tx);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  sqliteDb.exec('BEGIN IMMEDIATE;');
  const tx = {
    query: async (sql, params = []) => runSqliteStatement(sqliteDb, sql, params),
    queryOne: async (sql, params = []) => {
      const [rows] = runSqliteStatement(sqliteDb, sql, params);
      return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    },
    execute: async (sql, params = []) => {
      const [res] = runSqliteStatement(sqliteDb, sql, params);
      return res;
    }
  };
  try {
    const result = await callback(tx);
    sqliteDb.exec('COMMIT;');
    return result;
  } catch (err) {
    try { sqliteDb.exec('ROLLBACK;'); } catch (_) { /* ignore rollback error */ }
    throw err;
  }
}

async function checkHealth() {
  const start = Date.now();
  try {
    if (!activeClient) {
      await initDatabase();
    }
    const row = await queryOne('SELECT 1 AS ok');
    return {
      connected: Boolean(row && Number(row.ok) === 1),
      engine: activeClient,
      latencyMs: Date.now() - start
    };
  } catch (_) {
    return {
      connected: false,
      engine: activeClient || env.db.client,
      latencyMs: Date.now() - start
    };
  }
}

function getActiveClient() {
  return activeClient;
}

async function closeDatabase() {
  initPromise = null;
  if (mysqlPool) {
    await mysqlPool.end().catch(() => {});
    mysqlPool = null;
  }
  if (sqliteDb) {
    try { sqliteDb.close(); } catch (_) { /* ignore */ }
    sqliteDb = null;
  }
  activeClient = null;
}

module.exports = {
  initDatabase,
  ensureMysqlDatabaseExists,
  query,
  queryOne,
  execute,
  execRaw,
  transaction,
  checkHealth,
  getActiveClient,
  closeDatabase,
  sanitizeDbError,
  buildMysqlSslConfig
};
