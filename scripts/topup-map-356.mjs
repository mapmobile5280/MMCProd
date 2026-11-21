#!/usr/bin/env node
/**
 * Tops the seeded map coverage up to 356 completed installations, the number
 * the map's Total Installations stat should read. Rows use metadata.seed_key
 * (map-topup-N), so running it again adds nothing once the target is met.
 *
 *   node scripts/topup-map-356.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

const TARGET_COMPLETED = 356;
const DEMO_EMAIL = 'map.demo@mapmobile.co';

const INSTALL_MINUTES = {
  REMOTE_START: [150, 240],
  SECURITY: [120, 180],
  SUBWOOFER: [120, 240],
  SPEAKERS: [180, 300],
  AMPLIFIER: [150, 300],
  HEAD_UNIT: [120, 240],
  LIGHTING: [90, 180],
  CUSTOM: [180, 300],
};

const MODELS = [
  ['Toyota', 'Tacoma'], ['Ford', 'F-150'], ['Chevrolet', 'Silverado'], ['Honda', 'Accord'],
  ['Subaru', 'Outback'], ['Jeep', 'Wrangler'], ['Tesla', 'Model 3'], ['Ram', '1500'],
  ['Nissan', 'Frontier'], ['GMC', 'Sierra'], ['Mazda', 'CX-5'], ['Kia', 'Telluride'],
];
const NOTES = [
  'Precision integration with factory harnesses.',
  'Calibrated for optimal acoustic performance.',
  'Hidden wiring architecture for a clean OEM look.',
  'Phase-aligned audio staging for superior imaging.',
];

const isSeeded = (row) => row.metadata && (row.metadata.seeded === true || row.metadata.seed_key);

async function main() {
  const { data: rows, error } = await svc.from('bookings').select('id, status, metadata');
  if (error) throw new Error(`bookings: ${error.message}`);

  const seededCompleted = rows.filter((r) => isSeeded(r) && ['completed', 'installed'].includes(r.status)).length;
  const needed = TARGET_COMPLETED - seededCompleted;
  console.log(`seeded completed: ${seededCompleted}, target: ${TARGET_COMPLETED}, to add: ${Math.max(0, needed)}`);
  if (needed <= 0) return;

  const { data: users } = await svc.auth.admin.listUsers({ page: 1, perPage: 200 });
  const user = users?.users.find((u) => u.email === DEMO_EMAIL);
  if (!user) throw new Error(`demo user ${DEMO_EMAIL} missing — run scripts/seed-map-jobs.mjs first`);

  const { data: vehicle } = await svc.from('vehicles').select('id').eq('user_id', user.id).limit(1).maybeSingle();
  const { data: address } = await svc.from('addresses').select('id').eq('user_id', user.id).limit(1).maybeSingle();
  const { data: cities } = await svc.from('city_marker_groups').select('name, latitude, longitude, radius').order('name');
  const { data: services } = await svc
    .from('services')
    .select('id, name, base_price, category')
    .eq('active', true)
    .order('base_price', { ascending: true });
  if (!cities?.length || !services?.length) throw new Error('missing cities or services');

  const existingKeys = new Set(rows.map((r) => r.metadata?.seed_key).filter(Boolean));
  const now = Date.now();
  const inserts = [];

  for (let i = 0; i < needed; i++) {
    const seedKey = `map-topup-${i}`;
    if (existingKeys.has(seedKey)) continue;

    const city = cities[Math.floor((i * cities.length) / Math.max(1, needed))];
    const miles = Math.sqrt(Math.random()) * city.radius * 0.8;
    const heading = Math.random() * 2 * Math.PI;
    const latitude = city.latitude + (miles * Math.sin(heading)) / 69;
    const longitude = city.longitude + (miles * Math.cos(heading)) / (69 * Math.cos((city.latitude * Math.PI) / 180));

    const service = services[i % services.length];
    const [make, model] = MODELS[i % MODELS.length];
    const [minMinutes, maxMinutes] = INSTALL_MINUTES[service.category] ?? [120, 240];
    const elapsed = minMinutes + ((i * 29 + 7) % (maxMinutes - minMinutes + 1));

    // Kept older than the newest seeds so the map's five orange "recent"
    // completions stay the genuinely latest jobs.
    const createdAt = new Date(now - (2.5 + i * 1.4) * 24 * 3600 * 1000);
    const updatedAt = new Date(createdAt.getTime() + elapsed * 60 * 1000);
    const total = Number(service.base_price) + (i % 3) * 40;

    inserts.push({
      user_id: user.id,
      vehicle_id: vehicle?.id ?? null,
      address_id: address?.id ?? null,
      service_id: service.id,
      status: 'completed',
      payment_status: 'paid',
      payment_method: 'now',
      service_address: `${200 + i * 37} Main St, ${city.name}, CO`,
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
      vehicle_year: 2015 + (i % 10),
      vehicle_make: make,
      vehicle_model: model,
      install_type: service.name,
      booking_date: createdAt.toISOString(),
      scheduled_time: `${String(9 + (i % 8)).padStart(2, '0')}:00`,
      start_time: createdAt.toISOString(),
      elapsed_time: elapsed,
      technician_notes: NOTES[i % NOTES.length],
      customer_legal_name: `Map Demo ${i + 1}`,
      customer_preferred_name: 'Map',
      customer_email: DEMO_EMAIL,
      address_type: 'residential',
      business_install_authorized: false,
      total_amount: total,
      paid_amount: total,
      tax_amount: 0,
      fee_amount: 0,
      metadata: { seed_key: seedKey, seeded: true, seeded_by: 'scripts/topup-map-356.mjs' },
      created_at: createdAt.toISOString(),
      updated_at: updatedAt.toISOString(),
    });
  }

  if (!inserts.length) return;

  const { data: inserted, error: insertError } = await svc
    .from('bookings')
    .insert(inserts)
    .select('id, service_id, total_amount, created_at');
  if (insertError) throw new Error(`insert bookings: ${insertError.message}`);

  const { error: itemError } = await svc.from('booking_items').insert(
    inserted.map((b) => ({ booking_id: b.id, service_id: b.service_id, quantity: 1, price: Number(b.total_amount) }))
  );
  if (itemError) throw new Error(`booking_items: ${itemError.message}`);

  const { error: paymentError } = await svc.from('payments').insert(
    inserted.map((b) => ({
      booking_id: b.id,
      amount: Number(b.total_amount),
      status: 'SUCCEEDED',
      currency: 'usd',
      stripe_payment_id: `seed_${b.id.slice(0, 8)}`,
    }))
  );
  if (paymentError) throw new Error(`payments: ${paymentError.message}`);

  const { error: ledgerError } = await svc.from('booking_payments').insert(
    inserted.map((b) => ({
      booking_id: b.id,
      amount: Number(b.total_amount),
      payment_method: 'now',
      payment_type: 'full',
      status: 'succeeded',
      notes: 'Seeded map coverage payment',
      created_at: b.created_at,
    }))
  );
  if (ledgerError) throw new Error(`booking_payments: ${ledgerError.message}`);

  console.log(`added ${inserted.length} seeded completions across ${new Set(inserts.map((r) => r.service_address)).size} addresses`);
}

main().catch((error) => {
  console.error(`top-up failed: ${error.message}`);
  process.exit(1);
});
