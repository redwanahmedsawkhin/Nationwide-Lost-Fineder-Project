'use strict';

const db = require('../src/config/database');
const env = require('../src/config/environment');

async function testConnection() {
  try {
    const client = await db.initDatabase({ ensureDatabase: true });
    const health = await db.checkHealth();
    if (!health.connected) {
      throw new Error('Database ping failed.');
    }

    let version = 'unknown';
    let tableCount = 0;
    if (client === 'mysql') {
      const vRow = await db.queryOne('SELECT VERSION() AS ver, DATABASE() AS db_name');
      version = `MySQL ${vRow.ver} (${vRow.db_name})`;
      const tRow = await db.queryOne(
        'SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_schema = ?',
        [vRow.db_name]
      );
      tableCount = Number(tRow?.cnt || 0);
    } else {
      const vRow = await db.queryOne('SELECT sqlite_version() AS ver');
      version = `SQLite ${vRow.ver}`;
      const tRow = await db.queryOne("SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type = 'table'");
      tableCount = Number(tRow?.cnt || 0);
    }

    console.log(`[DB Test] Connection OK | Engine: ${client} | ${version} | Tables: ${tableCount} | Latency: ${health.latencyMs}ms`);
    await db.closeDatabase();
    process.exit(0);
  } catch (err) {
    console.error(`[DB Test] FAILED (${err.code || err.message})`);
    console.error(`[DB Test] Check that AMPPS MySQL is running on ${env.db.host}:${env.db.port} and verify DB_USER / DB_PASSWORD / DB_NAME in .env.`);
    await db.closeDatabase().catch(() => {});
    process.exit(1);
  }
}

testConnection();
