'use strict';

require('../../src/config/environment');
const db = require('../../src/config/database');
const demoEnv = require('../../src/services/demoEnvironmentService');

async function main() {
  await db.initDatabase();
  const summary = await demoEnv.resetExamDemo({ silent: false });
  console.log('[Demo Reset] Complete:', JSON.stringify(summary));
  await db.closeDatabase();
}

main().catch(async (err) => {
  console.error('[Demo Reset] Error:', err.message);
  await db.closeDatabase().catch(() => {});
  process.exit(1);
});
