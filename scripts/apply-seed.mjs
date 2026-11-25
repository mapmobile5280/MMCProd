#!/usr/bin/env node
/**
 * Applies seed_sfd_catalog.sql to the database in DATABASE_URL and prints counts.
 *
 *   node scripts/apply-seed.mjs            # uses DATABASE_URL / DIRECT_URL
 *   DATABASE_URL=postgres://... node scripts/apply-seed.mjs
 *
 * DATABASE_URL is read from the environment first, then from .env.local.
 * The seed is idempotent: staging and the duplicate archive are rebuilt, while
 * products and services are only added when their name does not exist yet.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const seedPath = join(root, 'seed_sfd_catalog.sql');

function loadEnvLocal() {
  const file = join(root, '.env.local');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

loadEnvLocal();

const url = process.env.DATABASE_URL || process.env.DIRECT_URL;
if (!url) {
  console.error('DATABASE_URL (or DIRECT_URL) is not set — nothing to seed.');
  process.exit(1);
}

let host = 'unknown';
try {
  host = new URL(url).hostname;
} catch {
  console.error('DATABASE_URL is not a valid connection string.');
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  ssl: /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host) ? undefined : { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

const one = async (sql) => Number(Object.values((await client.query(sql)).rows[0])[0]);

try {
  await client.connect();
  console.log(`connected: ${host}`);

  const REQUIRED = ['products', 'services', 'bookings', 'profiles', 'city_marker_groups'];
  const tables = (await client.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' and table_name = any($1)`,
    [REQUIRED]
  )).rows.map((r) => r.table_name);
  const missing = REQUIRED.filter((t) => !tables.includes(t));
  console.log(missing.length
    ? `missing table(s): ${missing.join(', ')} — applying schema_app.sql`
    : 'applying schema_app.sql (idempotent migration)');
  await client.query(readFileSync(join(root, 'schema_app.sql'), 'utf8'));

  // Policies need auth.uid(), so they are only applied on Supabase-style databases.
  // They run last because the seed recreates the staging tables, which drops RLS.
  const hasAuthSchema = (await client.query(
    `select 1 from pg_namespace where nspname = 'auth'`
  )).rowCount > 0;

  const sql = readFileSync(seedPath, 'utf8');
  const started = Date.now();
  await client.query(sql);
  await client.query(readFileSync(join(root, 'seed_operations.sql'), 'utf8'));

  if (hasAuthSchema) {
    await client.query(readFileSync(join(root, 'rls_policies.sql'), 'utf8'));
  }

  // Schema migrations ship with the seed: every file in migrations/ is applied
  // in filename order, which is what put the late-change booking guard on the
  // database. Each migration is written to be safe to re-run.
  const migrationsDir = join(root, 'migrations');
  const migrations = existsSync(migrationsDir)
    ? readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort()
    : [];
  for (const file of migrations) {
    await client.query(readFileSync(join(migrationsDir, file), 'utf8'));
  }

  const catalogRows = await one('select count(*) from public.sfd_denver_catalog');
  const distinctSkus = await one('select count(*) from public.sfd_denver_catalog_resolved');
  const duplicates = await one('select count(*) from public.sfd_denver_catalog_duplicates');
  const brandConflicts = await one('select count(*) from public.sfd_denver_catalog_duplicates where brand_differs');
  const priceConflicts = await one('select count(*) from public.sfd_denver_catalog_duplicates where price_differs');
  const products = await one('select count(*) from public.products');
  const catalogProducts = await one(`
    select count(*) from public.sfd_denver_catalog_resolved r
    join public.products p on p.name = r.product_name`);
  const packages = await one(`select count(*) from public.services where description like 'Set-price bundle of %'`);
  const placeholderSkus = await one(`
    select count(*) from public.sfd_denver_catalog
     where sku !~ '^[A-Za-z0-9][A-Za-z0-9._/+#-]{1,49}$'
        or lower(sku) ~ '(mock|dummy|fake|sample|placeholder|todo|xxx|test)'`);
  const packageRows = (await client.query(`
    select name, base_price, estimated_time from public.services
     where description like 'Set-price bundle of %' order by base_price desc`)).rows;

  console.log(`applied in ${Date.now() - started} ms`);
  console.log(`migrations             ${migrations.length} applied`);
  console.log(`catalog rows          ${catalogRows}`);
  console.log(`distinct SKUs         ${distinctSkus}`);
  console.log(`duplicate rows settled ${duplicates} (brand differs: ${brandConflicts}, price differs: ${priceConflicts})`);
  console.log(`products total        ${products} (from catalog: ${catalogProducts})`);
  console.log(`install packages      ${packages}`);
  console.log(`placeholder-like SKUs ${placeholderSkus}`);
  if (hasAuthSchema) {
    const noRls = await one(`
      select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity = false
         and c.relname not like 'pg_%'`);
    const policies = await one(`select count(*) from pg_policies where schemaname = 'public'`);
    console.log(`rls                   ${noRls === 0 ? 'enabled on every public table' : `MISSING on ${noRls} table(s)`}, ${policies} policies`);
  }
  console.log(`availability days     ${await one('select count(*) from public.availability_settings')}`);
  console.log(`active shipping rates ${await one('select count(*) from public.shipping_rates where active')}`);
  for (const p of packageRows) {
    console.log(`  $${Number(p.base_price).toFixed(2).padStart(7)}  ${p.name}  (${p.estimated_time} min)`);
  }
  if (placeholderSkus > 0) process.exitCode = 2;
} catch (error) {
  console.error(`seed failed: ${error.code ?? ''} ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
