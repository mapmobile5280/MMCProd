/**
 * Applies migrations/2026-11-17_booking_payments_unique_payment_intent.sql.
 *
 * Refuses to run if existing rows already share a payment_intent_id, so a real
 * double-charge stays visible instead of being silently folded away.
 *
 * Usage: node scripts/apply-payment-dedupe.mjs
 */
import pg from 'pg';
import { readFile } from 'node:fs/promises';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const client = new pg.Client({ connectionString, ssl: { rejectUnauthorized: false } });

try {
  await client.connect();

  const { rows: duplicates } = await client.query(`
    SELECT payment_intent_id, COUNT(*)::int AS rows
    FROM public.booking_payments
    WHERE payment_intent_id IS NOT NULL
    GROUP BY payment_intent_id
    HAVING COUNT(*) > 1
  `);

  if (duplicates.length > 0) {
    console.error('Refusing to apply: duplicate payment_intent_id rows already exist.');
    for (const row of duplicates) {
      console.error(`  ${row.payment_intent_id}: ${row.rows} rows`);
    }
    console.error('Reconcile those bookings (refund or delete the extra rows) and rerun.');
    process.exit(2);
  }

  const migration = await readFile(
    new URL('../migrations/2026-11-17_booking_payments_unique_payment_intent.sql', import.meta.url),
    'utf8'
  );
  await client.query(migration);

  const { rows: constraint } = await client.query(`
    SELECT conname, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE conrelid = 'public.booking_payments'::regclass
      AND conname = 'booking_payments_payment_intent_id_key'
  `);

  if (constraint.length === 0) {
    console.error('Migration ran but the constraint is missing.');
    process.exit(1);
  }

  console.log('Applied:', constraint[0].conname, '-', constraint[0].definition);
} catch (error) {
  console.error('Migration failed:', error.message);
  process.exit(1);
} finally {
  await client.end();
}
