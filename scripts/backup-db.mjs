#!/usr/bin/env node
/**
 * Dumps every public table to a timestamped JSON file under backups/.
 *
 *   node scripts/backup-db.mjs                 # all tables
 *   node scripts/backup-db.mjs bookings profiles
 *
 * Restore with scripts/restore-db.mjs <file>. Reads DATABASE_URL from the
 * environment or .env.local. Bookings, the payment ledger and profiles are the
 * tables worth running this for on a schedule.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';

const env = Object.fromEntries(
  readFileSync('.env.local', 'utf8')
    .split('\n')
    .filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, '')];
    })
);

const url = process.env.DATABASE_URL || env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const sql = postgres(url, { max: 1, ssl: 'require' });

try {
  const requested = process.argv.slice(2);
  const tables = requested.length
    ? requested
    : (
        await sql`
          select table_name from information_schema.tables
          where table_schema = 'public' and table_type = 'BASE TABLE'
          order by table_name
        `
      ).map((row) => row.table_name);

  const dump = { createdAt: new Date().toISOString(), tables: {} };
  let rows = 0;

  for (const table of tables) {
    // Table names come from information_schema (or the caller's argv), and are
    // quoted as identifiers rather than passed as values.
    const data = await sql.unsafe(`select * from public."${String(table).replace(/"/g, '""')}"`);
    dump.tables[table] = data;
    rows += data.length;
    console.log(`  ${table}: ${data.length} rows`);
  }

  mkdirSync('backups', { recursive: true });
  const file = `backups/${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, JSON.stringify(dump));
  console.log(`PASS  wrote ${file} (${tables.length} tables, ${rows} rows)`);
} catch (error) {
  console.error('backup failed:', error.message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
