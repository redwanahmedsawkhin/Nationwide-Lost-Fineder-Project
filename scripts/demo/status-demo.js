'use strict';

require('../../src/config/environment');
const db = require('../../src/config/database');
const demoEnv = require('../../src/services/demoEnvironmentService');

async function main() {
  await db.initDatabase();
  const status = await demoEnv.getExamDemoStatus();
  console.log('=== LostFinder Bangladesh — Exam Demo Status ===');
  console.log(JSON.stringify(status, null, 2));
  await db.closeDatabase();
}

main().catch(async (err) => {
  console.error('[Demo Status] Error:', err.message);
  await db.closeDatabase().catch(() => {});
  process.exit(1);
});
