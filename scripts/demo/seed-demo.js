'use strict';

const env = require('../../src/config/environment');
const db = require('../../src/config/database');
const { runMigrations } = require('../../database/migrate');
const demoEnv = require('../../src/services/demoEnvironmentService');
const modelManager = require('../../src/services/ai/modelManager');

function printDemoCredentialsTable() {
  const baseUrl = String(env.appUrl || `http://localhost:${env.port}`).replace(/\/+$/, '');
  const loginUrl = `${baseUrl}/auth/login`;
  const pwd = demoEnv.DEMO_DEFAULT_PASSWORD;

  console.log('\n================================================================================');
  console.log(' LOSTFINDER BANGLADESH — LOCAL EXAM DEMO CREDENTIALS (NON-PRODUCTION ONLY)');
  console.log('================================================================================');
  console.log(` Homepage URL    : ${baseUrl}/`);
  console.log(` Login URL       : ${loginUrl}`);
  console.log('--------------------------------------------------------------------------------');
  console.log(
    `${'Role'.padEnd(20)} | ${'Email'.padEnd(32)} | Password`
  );
  console.log('--------------------------------------------------------------------------------');
  const labels = {
    admin: 'Demo Admin',
    moderator: 'Demo Moderator',
    ownerA: 'Lost Owner A',
    ownerB: 'Lost Owner B',
    finderA: 'Found Reporter A',
    finderB: 'Found Reporter B',
    claimant: 'Demo Claimant'
  };
  for (const u of demoEnv.DEMO_USERS) {
    const label = labels[u.key] || u.role;
    console.log(`${label.padEnd(20)} | ${u.email.padEnd(32)} | ${pwd}`);
  }
  console.log('================================================================================');
  console.log(' Note: Demo accounts are isolated (is_demo = 1) and disabled in production.');
  console.log('================================================================================\n');
}

async function main() {
  await db.initDatabase();
  await runMigrations({ silent: true });
  const summary = await demoEnv.seedExamDemo({ silent: false, runAiMatching: true });
  console.log('[Demo Seed] Complete:', JSON.stringify(summary));
  printDemoCredentialsTable();
  await modelManager.unloadAllModels();
  await db.closeDatabase();
}

main().catch(async (err) => {
  console.error('[Demo Seed] Error:', err.message);
  await modelManager.unloadAllModels().catch(() => {});
  await db.closeDatabase().catch(() => {});
  process.exit(1);
});
