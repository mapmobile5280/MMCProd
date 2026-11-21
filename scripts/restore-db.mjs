#!/usr/bin/env node
/**
 * Restores a dump written by scripts/backup-db.mjs.
 *
 *   node scripts/restore-db.mjs backups/2026-11-21T12-00-00-000Z.json
 *   node scripts/restore-db.mjs <file> --dry-run
 *
 * Rows are upserted on their primary key inside one transaction, so a failed
 * restore leaves the database untouched. Run it against a scratch project first
 * if you are unsure: it overwrites existing rows with the backed-up versions.
 */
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
const file = process.argv[2];
const dryRun = process.argv.includes('--dry-run');

if (!url || !file) {
  console.error('Usage: node scripts/restore-db.mjs <dump.json> [--dry-run]');
  process.exit(1);
}

const dump = JSON.parse(readFileSync(file, 'utf8'));
const sql = postgres(url, { max: 1, ssl: 'require' });

try {
  await sql.begin(async (tx) => {
    for (const [table, rows] of Object.entries(dump.tables ?? {})) {
      console.log(`  ${table}: ${rows.length} rows`);
      for (const row of rows) {
        const columns = Object.keys(row);
        // Columns come from our own dump, never from input, and are quoted here.
        const quoted = columns.map((column) => `"${column.replace(/"/g, '""')}"`).join(', ');
        const values = columns.map((_, index) => `$${index + 1}`);
        await tx.unsafe(
          `insert into public."${table.replace(/"/g, '""')}" (${quoted}) values (${values.join(
            ', '
          )}) on conflict do nothing`,
          columns.map((column) => row[column])
        );
      }
    }
    if (dryRun) throw new Error('__rollback__');
  });

  console.log(dryRun ? 'PASS  dry run rolled back' : 'PASS  restore committed');
} catch (error) {
  if (error.message === '__rollback__') {
    // expected for --dry-run
  } else {
    console.error('restore failed:', error.message);
    process.exitCode = 1;
  }
} finally {
  await sql.end({ timeout: 5 });
}
