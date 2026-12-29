'use strict';

const fs = require('fs');
const path = require('path');
const db = require('../src/config/database');

/**
 * Converts MySQL 8.x DDL statements to equivalent SQLite 3 DDL
 * preserving PRIMARY KEY, FOREIGN KEY, UNIQUE constraints, CHECK enums, and INDEXes.
 */
function convertMysqlDdlToSqlite(mysqlSql) {
  const statements = [];
  const indexStatements = [];

  // Strip SQL comments and split by semicolon
  const cleaned = mysqlSql
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  const rawBlocks = cleaned
    .split(/;\s*(?:\r?\n|$)/)
    .map((b) => b.trim())
    .filter(Boolean);

  for (const block of rawBlocks) {
    if (!/^CREATE\s+TABLE/i.test(block)) {
      // Strip MySQL-only "AFTER col" clauses and convert INSERT IGNORE / INDEX for SQLite compatibility
      let converted = block
        .replace(/\s+AFTER\s+`?\w+`?/gi, '')
        .replace(/^INSERT\s+IGNORE\s+INTO/i, 'INSERT OR IGNORE INTO')
        .replace(/^CREATE\s+UNIQUE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS)/i, 'CREATE UNIQUE INDEX IF NOT EXISTS ')
        .replace(/^CREATE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS)/i, 'CREATE INDEX IF NOT EXISTS ');
      statements.push(converted + ';');
      continue;
    }

    const tableMatch = block.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?/i);
    const tableName = tableMatch ? tableMatch[1] : 'unknown';

    // Remove ENGINE / CHARSET / COLLATE trailing clause
    let body = block.replace(/\)\s*ENGINE\s*=[\s\S]*$/i, ')');

    // Extract inline INDEX lines and convert to separate CREATE INDEX statements
    const lines = body.split('\n');
    const keptLines = [];
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      const idxMatch = line.match(/^\s*INDEX\s+`?(\w+)`?\s*\(([^)]+)\)\s*,?\s*$/i);
      if (idxMatch) {
        indexStatements.push(`CREATE INDEX IF NOT EXISTS ${idxMatch[1]} ON ${tableName} (${idxMatch[2]});`);
        continue;
      }
      // Convert UNIQUE KEY uq_name (cols) -> UNIQUE (cols)
      line = line.replace(/UNIQUE\s+KEY\s+`?\w+`?\s*\(/i, 'UNIQUE (');
      // Convert INT AUTO_INCREMENT PRIMARY KEY -> INTEGER PRIMARY KEY AUTOINCREMENT
      line = line.replace(/\bINT\s+AUTO_INCREMENT\s+PRIMARY\s+KEY\b/i, 'INTEGER PRIMARY KEY AUTOINCREMENT');
      // Convert TINYINT(1) -> INTEGER
      line = line.replace(/\bTINYINT\(\d+\)/gi, 'INTEGER');
      // Convert ENUM(...) -> TEXT CHECK (...)
      line = line.replace(/(`?\w+`?)\s+ENUM\(([^)]+)\)/gi, '$1 TEXT CHECK($1 IN ($2))');
      // Remove ON UPDATE CURRENT_TIMESTAMP
      line = line.replace(/\s+ON\s+UPDATE\s+CURRENT_TIMESTAMP/gi, '');
      // Convert DECIMAL(x,y) -> REAL
      line = line.replace(/\bDECIMAL\(\d+,\s*\d+\)/gi, 'REAL');
      // Convert BIGINT UNSIGNED -> INTEGER and MEDIUMTEXT -> TEXT
      line = line.replace(/\bBIGINT\s+UNSIGNED\b/gi, 'INTEGER');
      line = line.replace(/\bMEDIUMTEXT\b/gi, 'TEXT');
      keptLines.push(line);
    }

    // Remove trailing comma before final closing paren
    let rebuilt = keptLines.join('\n').replace(/,(\s*\n\s*\))/g, '$1');
    statements.push(rebuilt + ';');
  }

  return [...statements, ...indexStatements].join('\n\n');
}

async function runMigrations(options = {}) {
  const client = await db.initDatabase({ ensureDatabase: true, ...options });
  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.sqlite.sql'))
    .sort();

  // Ensure schema_migrations exists first
  if (client === 'sqlite') {
    await db.execRaw(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        version VARCHAR(100) NOT NULL UNIQUE,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
  } else {
    await db.execRaw(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        version VARCHAR(100) NOT NULL UNIQUE,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
  }

  const [appliedRows] = await db.query('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const file of files) {
    if (applied.has(file)) continue;
    const sqliteOverridePath = path.join(migrationsDir, file.replace(/\.sql$/, '.sqlite.sql'));
    let sqlToRun;
    if (client === 'sqlite' && fs.existsSync(sqliteOverridePath)) {
      sqlToRun = fs.readFileSync(sqliteOverridePath, 'utf8');
    } else {
      const rawSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      sqlToRun = client === 'sqlite' ? convertMysqlDdlToSqlite(rawSql) : rawSql;
    }
    await db.execRaw(sqlToRun, { ignoreDuplicateSchemaErrors: true });
    await db.execute('INSERT INTO schema_migrations (version) VALUES (?)', [file]);
    if (!options.silent) {
      console.log(`[Migrate] Applied ${file} (${client})`);
    }
  }

  return { client, appliedCount: files.length };
}

if (require.main === module) {
  runMigrations()
    .then(async (res) => {
      console.log(`[Migrate] Done using ${res.client}.`);
      await db.closeDatabase();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[Migrate] Error:', err);
      await db.closeDatabase();
      process.exit(1);
    });
}

module.exports = { runMigrations, convertMysqlDdlToSqlite };
