#!/usr/bin/env node
/**
 * Applies schema_tech_tracking.sql to the database in DATABASE_URL.
 *
 *   node scripts/apply-tech-tracking.mjs
 *
 * Reads DATABASE_URL from the environment first, then .env.local, the same way
 * scripts/apply-seed.mjs does. The SQL is idempotent (create table if not
 * exists), so running it twice is safe.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvLocal() {
  const path = join(root, '.env.local');
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (!match) continue;
    const [, key, raw] = match;
    if (process.env[key]) continue;
    process.env[key] = raw.trim().replace(/^["']|["']$/g, '');
  }
}

loadEnvLocal();

const connectionString = process.env.DATABASE_URL || process.env.DIRECT_URL;
if (!connectionString) {
  console.error('DATABASE_URL (or DIRECT_URL) is not set.');
  process.exit(1);
}

const sql = readFileSync(join(root, 'schema_tech_tracking.sql'), 'utf8');
const client = new pg.Client({ connectionString, ssl: { rejectUnauthorized: false } });

try {
  await client.connect();
  await client.query(sql);
  const { rows } = await client.query(
    "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = 'tech_locations' order by ordinal_position"
  );
  console.log('tech_locations columns:');
  for (const row of rows) console.log(`  ${row.column_name} ${row.data_type}`);
  console.log(`\nApplied schema_tech_tracking.sql (${rows.length} columns).`);
} catch (error) {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
