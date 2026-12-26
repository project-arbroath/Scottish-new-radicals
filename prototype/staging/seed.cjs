'use strict';
const { Pool } = require('pg');
const { seedFixtures } = require('../fixtures.cjs');
const { stagingDatabase } = require('./database.cjs');

async function main() {
  const pool = new Pool(stagingDatabase(process.env, 'migration'));
  try {
    await seedFixtures(pool);
    process.stdout.write('Synthetic staging fixtures verified.\n');
  } finally {
    await pool.end();
  }
}
main().catch(() => { process.stderr.write('Could not seed staging fixtures. Check the migration connection and schema.\n'); process.exitCode = 1; });
