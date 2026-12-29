'use strict';

/**
 * Safe Demo Data Audit & Cleanup Script.
 *
 * DRY-RUN BY DEFAULT:
 *   npm run demo:cleanup
 *   -> Lists every `is_demo = 1` user, lost report, found report, match, recovery,
 *      and demo organization record WITHOUT deleting anything.
 *
 * CONFIRMED CLEANUP (explicit opt-in only):
 *   npm run demo:cleanup -- --confirm
 *   -> Removes ONLY flagged demo records inside a single database transaction.
 *   -> Strictly preserves ALL real users (is_demo = 0), real reports, real claims,
 *      real conversations, and real messages.
 */

const db = require('../src/config/database');

async function inspectDemoRecords() {
  const [demoUsers] = await db.query('SELECT id, full_name, email FROM users WHERE is_demo = 1 ORDER BY id');
  const [demoLost] = await db.query(
    `SELECT lr.id, lr.case_id, lr.item_id, i.item_name
     FROM lost_reports lr JOIN items i ON lr.item_id = i.id
     WHERE lr.is_demo = 1 ORDER BY lr.id`
  );
  const [demoFound] = await db.query(
    `SELECT fr.id, fr.case_id, fr.item_id, i.item_name
     FROM found_reports fr JOIN items i ON fr.item_id = i.id
     WHERE fr.is_demo = 1 ORDER BY fr.id`
  );
  const [demoRecoveries] = await db.query('SELECT id, recovery_code FROM recovery_records WHERE is_demo = 1');
  const [demoOrgs] = await db.query(
    "SELECT id, name, registration_number FROM organizations WHERE registration_number LIKE '%DEMO%' OR name LIKE '%(Demo Application)%'"
  );
  const realUsers = await db.queryOne('SELECT COUNT(*) AS cnt FROM users WHERE is_demo = 0 AND deleted_at IS NULL');
  const realLost = await db.queryOne('SELECT COUNT(*) AS cnt FROM lost_reports WHERE is_demo = 0 AND deleted_at IS NULL');
  const realFound = await db.queryOne('SELECT COUNT(*) AS cnt FROM found_reports WHERE is_demo = 0 AND deleted_at IS NULL');

  return {
    demoUsers,
    demoLost,
    demoFound,
    demoRecoveries,
    demoOrgs,
    preservedCounts: {
      realUsers: Number(realUsers?.cnt || 0),
      realLostReports: Number(realLost?.cnt || 0),
      realFoundReports: Number(realFound?.cnt || 0)
    }
  };
}

async function run() {
  const confirmed = process.argv.includes('--confirm');
  await db.initDatabase();

  const report = await inspectDemoRecords();

  console.log('=== LostFinder Bangladesh — Demo Data Audit ===');
  console.log(`Mode: ${confirmed ? 'CONFIRMED CLEANUP (--confirm)' : 'DRY-RUN (no data modified)'}`);
  console.log(`Preserved Real Records: ${report.preservedCounts.realUsers} real user(s), ${report.preservedCounts.realLostReports} real lost report(s), ${report.preservedCounts.realFoundReports} real found report(s)`);
  console.log(`Demo Users (is_demo=1): ${report.demoUsers.length}`, report.demoUsers.map((u) => `#${u.id} ${u.email}`));
  console.log(`Demo Lost Reports (is_demo=1): ${report.demoLost.length}`, report.demoLost.map((r) => `${r.case_id} (${r.item_name})`));
  console.log(`Demo Found Reports (is_demo=1): ${report.demoFound.length}`, report.demoFound.map((r) => `${r.case_id} (${r.item_name})`));
  console.log(`Demo Recovery Records (is_demo=1): ${report.demoRecoveries.length}`);
  console.log(`Demo Organizations: ${report.demoOrgs.length}`, report.demoOrgs.map((o) => `#${o.id} ${o.name}`));

  if (!confirmed) {
    console.log('\nDry-run complete. No records were deleted.');
    console.log('To remove ONLY the demo records listed above, run: npm run demo:cleanup -- --confirm');
    await db.closeDatabase();
    process.exit(0);
  }

  // Safety check: refuse to delete any demo report that has a claim/conversation from a real user
  const realClaimsOnDemo = await db.queryOne(
    `SELECT COUNT(*) AS cnt
     FROM claims cl
     JOIN users u ON cl.claimant_id = u.id
     JOIN found_reports fr ON cl.found_report_id = fr.id
     WHERE fr.is_demo = 1 AND u.is_demo = 0`
  );
  if (Number(realClaimsOnDemo?.cnt || 0) > 0) {
    console.error('[DemoCleanup] ABORTED: One or more real user claims exist on demo found reports. Resolve or archive them manually before cleanup.');
    await db.closeDatabase();
    process.exit(1);
  }

  await db.transaction(async (tx) => {
    const demoItemIds = [
      ...report.demoLost.map((r) => r.item_id),
      ...report.demoFound.map((r) => r.item_id)
    ];

    if (report.demoRecoveries.length > 0) {
      await tx.execute('DELETE FROM recovery_records WHERE is_demo = 1');
    }
    // Remove claims submitted by demo users before removing demo reports/users
    await tx.execute('DELETE FROM claims WHERE claimant_id IN (SELECT id FROM users WHERE is_demo = 1)');
    if (report.demoLost.length > 0) {
      await tx.execute('DELETE FROM lost_reports WHERE is_demo = 1');
    }
    if (report.demoFound.length > 0) {
      await tx.execute('DELETE FROM found_reports WHERE is_demo = 1');
    }
    for (const itemId of demoItemIds) {
      await tx.execute('DELETE FROM items WHERE id = ?', [itemId]);
    }
    if (report.demoOrgs.length > 0) {
      for (const org of report.demoOrgs) {
        await tx.execute('DELETE FROM organizations WHERE id = ?', [org.id]);
      }
    }
    if (report.demoUsers.length > 0) {
      for (const u of report.demoUsers) {
        await tx.execute('DELETE FROM notifications WHERE user_id = ?', [u.id]);
        await tx.execute('DELETE FROM sessions WHERE data LIKE ?', [`%"userId":${u.id}%`]);
        await tx.execute('DELETE FROM users WHERE id = ? AND is_demo = 1', [u.id]);
      }
    }
  });

  console.log('\nDemo records cleaned up safely. All real user accounts, reports, claims, and messages remain intact.');
  await db.closeDatabase();
  process.exit(0);
}

run().catch(async (err) => {
  console.error('[DemoCleanup] Error:', err.message);
  await db.closeDatabase().catch(() => {});
  process.exit(1);
});
