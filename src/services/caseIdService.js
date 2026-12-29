'use strict';

const db = require('../config/database');

/**
 * Generates a unique sequential Case ID in format: LF-BD-YYYY-XXXXXX
 * Uses a database transaction to prevent duplicates under concurrency.
 */
async function generateCaseId(tx = null) {
  const year = new Date().getFullYear();

  const runner = async (conn) => {
    const existing = await conn.queryOne('SELECT last_number FROM case_sequences WHERE seq_year = ?', [year]);
    let nextNumber = 1;
    if (!existing) {
      await conn.execute('INSERT INTO case_sequences (seq_year, last_number) VALUES (?, ?)', [year, 1]);
    } else {
      nextNumber = Number(existing.last_number) + 1;
      await conn.execute('UPDATE case_sequences SET last_number = ? WHERE seq_year = ?', [nextNumber, year]);
    }
    return `LF-BD-${year}-${String(nextNumber).padStart(6, '0')}`;
  };

  if (tx) {
    return runner(tx);
  }
  return db.transaction(runner);
}

function generateReferenceCode(prefix) {
  const year = new Date().getFullYear();
  const rand = Math.floor(100000 + Math.random() * 900000);
  const stamp = Date.now().toString(36).toUpperCase().slice(-4);
  return `${prefix}-${year}-${stamp}${rand}`;
}

module.exports = {
  generateCaseId,
  generateReferenceCode
};
