#!/usr/bin/env node
/**
 * Applies scripts/sql/rate-limit.sql to the project database and checks that
 * the function actually counts.
 *
 *   node scripts/apply-rate-limit.mjs
 *
 * Reads DATABASE_URL from the environment or .env.local.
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
if (!url) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const sql = postgres(url, { max: 1, ssl: 'require' });

try {
  await sql.unsafe(readFileSync('scripts/sql/rate-limit.sql', 'utf8'));
  console.log('applied scripts/sql/rate-limit.sql');

  const bucket = `probe:${Date.now()}`;
  const rows = [];
  for (let i = 0; i < 3; i += 1) {
    const [row] = await sql`select * from public.bump_rate_limit(${bucket}, 2, 60)`;
    rows.push(row);
  }
  console.log('first three calls:', rows.map((r) => `allowed=${r.allowed} remaining=${r.remaining}`).join(' | '));

  const [row] = await sql`select * from public.bump_rate_limit(${bucket}, 2, 60)`;
  const ok =
    rows[0].allowed === true &&
    rows[1].allowed === true &&
    rows[2].allowed === false &&
    row.allowed === false &&
    row.retry_after > 0;
  console.log(ok ? 'PASS  limiter counts across calls' : 'FAIL  limiter did not behave');

  await sql`delete from public.api_rate_limits where bucket = ${bucket}`;
  process.exitCode = ok ? 0 : 1;
} catch (error) {
  console.error('migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
