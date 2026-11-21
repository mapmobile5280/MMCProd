#!/usr/bin/env node
/**
 * Seeds completed installations across every city in city_marker_groups, so the
 * service map shows real coverage instead of a handful of dots around Denver.
 * A city that already has bookings is topped up to its target, and the rows are
 * keyed in bookings.metadata.seed_key, so running this twice adds nothing.
 *
 *   node scripts/seed-map-jobs.mjs
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and the service role key (env or .env.local).
 * Created rows belong to a dedicated map.demo@mapmobile.co account and are
 * marked metadata.seeded = true; delete by that metadata to undo.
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

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

const svc = createClient(url, serviceKey, { auth: { persistSession: false } });
const DEMO_EMAIL = 'map.demo@mapmobile.co';
const DEMO_PASSWORD = 'MapDemo!2026';

const STREETS = [
  'Main St', 'S Broadway', 'N Pearl St', 'W Colfax Ave', 'E 2nd Ave', 'S Colorado Blvd',
  'N Federal Blvd', 'W 38th Ave', 'S Sheridan Blvd', 'E Arapahoe Rd', 'N Main St',
  'W 120th Ave', 'S Peoria St', 'E Iliff Ave', 'N Washington St', 'S Wadsworth Blvd',
];

const MAKE_MODELS = [
  ['Toyota', 'Tacoma', 'Truck'], ['Ford', 'F-150', 'Truck'], ['Chevrolet', 'Silverado', 'Truck'],
  ['Honda', 'Accord', 'Sedan'], ['Toyota', 'Camry', 'Sedan'], ['Subaru', 'Outback', 'SUV'],
  ['Jeep', 'Wrangler', 'SUV'], ['Ford', 'Explorer', 'SUV'], ['Tesla', 'Model 3', 'Sedan'],
  ['Ram', '1500', 'Truck'], ['Nissan', 'Frontier', 'Truck'], ['Chevrolet', 'Tahoe', 'SUV'],
  ['Honda', 'Civic', 'Sedan'], ['GMC', 'Sierra', 'Truck'], ['Toyota', '4Runner', 'SUV'],
  ['Mazda', 'CX-5', 'SUV'], ['Kia', 'Telluride', 'SUV'], ['Hyundai', 'Elantra', 'Sedan'],
  ['Ford', 'Bronco', 'SUV'], ['Chevrolet', 'Malibu', 'Sedan'],
];

// How long the work actually takes, from installers' own numbers: Compustar's
// installer survey puts a remote start at ~3 h and a car alarm at ~3 h, car
// audio forums report 2-4 h for a head unit, ~3 h for an amp + sub, 4-10 h for
// speakers with amplifiers, and 8 h+ for a full custom system.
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

/** Deterministic spread inside the realistic range, so reruns stay stable. */
function installMinutes(category, seedIndex) {
  const [min, max] = INSTALL_MINUTES[category] ?? [120, 240];
  return min + ((seedIndex * 37 + 11) % (max - min + 1));
}

const NOTES = [
  'Precision integration with factory harnesses.',
  'Calibrated for optimal acoustic performance.',
  'Weather-sealed connections for long-term reliability.',
  'Hidden wiring architecture for a clean OEM look.',
  'Advanced telemetry calibration completed.',
  'Seamless interface with existing vehicle controls.',
  'Phase-aligned audio staging for superior imaging.',
  'High-current power distribution system verified.',
];

const FIRST = ['Jordan', 'Casey', 'Riley', 'Morgan', 'Avery', 'Quinn', 'Rowan', 'Sasha', 'Devon', 'Kai'];
const LAST = ['Miller', 'Nguyen', 'Ramirez', 'Brooks', 'Patel', 'Fischer', 'Ortiz', 'Hayes', 'Larsen', 'Cruz'];

const pick = (list, i) => list[i % list.length];

/** A point inside the city's service radius, biased away from the exact centre. */
function pointInCity(city) {
  const miles = Math.sqrt(Math.random()) * city.radius * 0.85;
  const heading = Math.random() * 2 * Math.PI;
  const lat = city.latitude + (miles * Math.sin(heading)) / 69;
  const lng = city.longitude + (miles * Math.cos(heading)) / (69 * Math.cos((city.latitude * Math.PI) / 180));
  return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
}

async function ensureDemoUser() {
  const { data, error } = await svc.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (error) throw new Error(`listUsers: ${error.message}`);
  const existing = data.users.find((u) => u.email === DEMO_EMAIL);
  if (existing) return existing;
  const created = await svc.auth.admin.createUser({
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: 'Map Coverage Demo', role: 'customer' },
  });
  if (created.error) throw new Error(`createUser: ${created.error.message}`);
  return created.data.user;
}

async function main() {
  const user = await ensureDemoUser();

  const { data: cities, error: cityError } = await svc
    .from('city_marker_groups')
    .select('name, latitude, longitude, radius')
    .order('name');
  if (cityError) throw new Error(`city_marker_groups: ${cityError.message}`);
  if (!cities?.length) throw new Error('no service cities configured');

  const { data: services, error: serviceError } = await svc
    .from('services')
    .select('id, name, base_price, estimated_time')
    .eq('active', true)
    .order('base_price', { ascending: true });
  if (serviceError) throw new Error(`services: ${serviceError.message}`);
  if (!services.length) throw new Error('no active services — run scripts/apply-seed.mjs first');

  let vehicleId = null;
  const { data: vehicle } = await svc.from('vehicles').select('id').eq('user_id', user.id).limit(1).maybeSingle();
  if (vehicle) vehicleId = vehicle.id;
  else {
    const { data, error } = await svc
      .from('vehicles')
      .insert({ user_id: user.id, year: 2020, make: 'Toyota', model: 'Tacoma', type: 'Truck' })
      .select('id')
      .single();
    if (error) throw new Error(`vehicle: ${error.message}`);
    vehicleId = data.id;
  }

  let addressId = null;
  const { data: address } = await svc.from('addresses').select('id').eq('user_id', user.id).limit(1).maybeSingle();
  if (address) addressId = address.id;
  else {
    const { data, error } = await svc
      .from('addresses')
      .insert({ user_id: user.id, street: '1600 Broadway', city: 'Denver', state: 'CO', zip_code: '80202', label: 'Service base' })
      .select('id')
      .single();
    if (error) throw new Error(`address: ${error.message}`);
    addressId = data.id;
  }

  // Every city gets a base of jobs, and the wider service radius means more work.
  const { data: existingRows, error: existingError } = await svc
    .from('bookings')
    .select('id, service_address, metadata');
  if (existingError) throw new Error(`bookings: ${existingError.message}`);

  const seededKeys = new Set((existingRows ?? []).map((b) => b.metadata?.seed_key).filter(Boolean));
  const cityCounts = new Map();
  for (const row of existingRows ?? []) {
    for (const city of cities) {
      if ((row.service_address ?? '').toLowerCase().includes(city.name.toLowerCase())) {
        cityCounts.set(city.name, (cityCounts.get(city.name) ?? 0) + 1);
        break;
      }
    }
  }

  const now = Date.now();
  let createdBookings = 0;
  let createdItems = 0;
  let createdPayments = 0;
  const perCity = [];

  // The widest service areas get one live job each, so the map keeps a few white dots.
  const liveCities = [...cities].sort((a, b) => b.radius - a.radius).slice(0, 4).map((c) => c.name);

  for (const [cityIndex, city] of cities.entries()) {
    const target = 6 + Math.round(city.radius / 2);
    const have = cityCounts.get(city.name) ?? 0;
    const missing = Math.max(0, target - have);
    if (!missing) {
      perCity.push(`${city.name}: ${have} (already at target ${target})`);
      continue;
    }

    const rows = [];
    for (let i = 0; i < missing; i++) {
      const seedKey = `map-${city.name.toLowerCase().replace(/[^a-z]+/g, '-')}-${i}`;
      if (seededKeys.has(seedKey)) continue;

      const [lng, lat] = pointInCity(city);
      const street = `${100 + ((cityIndex * 37 + i * 53) % 8800)} ${pick(STREETS, cityIndex + i)}`;
      const [make, model] = pick(MAKE_MODELS, cityIndex * 3 + i * 7);
      const service = pick(services, cityIndex + i * 3);
      const first = pick(FIRST, cityIndex + i);
      const last = pick(LAST, cityIndex * 2 + i);
      const live = liveCities.includes(city.name) && i === 0;
      // Spread the history over the past ~14 months, newest first; the first
      // job in the first city lands half an hour ago so the map's "recent"
      // markers always have something genuinely fresh to show.
      const ageHours = 0.5 + i * 19 + cityIndex * 11;
      const createdAt = new Date(now - ageHours * 3600 * 1000);
      const updatedAt = new Date(createdAt.getTime() + (60 + (i % 5) * 25) * 60 * 1000);
      const total = Number(service.base_price) + (i % 4) * 45;

      rows.push({
        user_id: user.id,
        vehicle_id: vehicleId,
        address_id: addressId,
        service_id: service.id,
        status: live ? 'in_progress' : 'completed',
        payment_status: 'paid',
        payment_method: 'now',
        service_address: `${street}, ${city.name}, CO`,
        latitude: lat,
        longitude: lng,
        vehicle_year: 2014 + (i % 11),
        vehicle_make: make,
        vehicle_model: model,
        install_type: service.name,
        booking_date: createdAt.toISOString(),
        scheduled_time: `${String(9 + (i % 8)).padStart(2, '0')}:00`,
        start_time: live ? new Date(now - 45 * 60 * 1000).toISOString() : createdAt.toISOString(),
        elapsed_time: installMinutes(service.category, i + cityIndex),
        technician_notes: pick(NOTES, cityIndex + i),
        customer_legal_name: `${first} ${last}`,
        customer_preferred_name: first,
        customer_email: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
        address_type: 'residential',
        business_install_authorized: false,
        tech_contact_phone: `(303) 555-${String(1000 + ((cityIndex * 31 + i * 7) % 8999)).padStart(4, '0')}`,
        total_amount: total,
        paid_amount: total,
        tax_amount: 0,
        fee_amount: 0,
        metadata: { seed_key: seedKey, seeded: true, seeded_by: 'scripts/seed-map-jobs.mjs' },
        created_at: createdAt.toISOString(),
        updated_at: updatedAt.toISOString(),
      });
    }

    if (!rows.length) {
      perCity.push(`${city.name}: ${have} (already at target ${target})`);
      continue;
    }

    const { data: inserted, error } = await svc
      .from('bookings')
      .insert(rows)
      .select('id, service_id, total_amount, created_at');
    if (error) throw new Error(`bookings for ${city.name}: ${error.message}`);

    const items = inserted.map((row) => ({
      booking_id: row.id,
      service_id: row.service_id,
      quantity: 1,
      price: Number(row.total_amount),
    }));
    const payments = inserted.map((row) => ({
      booking_id: row.id,
      amount: Number(row.total_amount),
      status: 'SUCCEEDED',
      currency: 'usd',
      stripe_payment_id: `seed_${row.id.slice(0, 8)}`,
    }));
    const ledger = inserted.map((row) => ({
      booking_id: row.id,
      amount: Number(row.total_amount),
      payment_method: 'now',
      payment_type: 'full',
      status: 'succeeded',
      notes: 'Seeded map coverage payment',
      created_at: row.created_at,
    }));

    const { error: itemError } = await svc.from('booking_items').insert(items);
    if (itemError) throw new Error(`booking_items for ${city.name}: ${itemError.message}`);
    const { error: paymentError } = await svc.from('payments').insert(payments);
    if (paymentError) throw new Error(`payments for ${city.name}: ${paymentError.message}`);
    const { error: ledgerError } = await svc.from('booking_payments').insert(ledger);
    if (ledgerError) throw new Error(`booking_payments for ${city.name}: ${ledgerError.message}`);

    createdBookings += inserted.length;
    createdItems += items.length;
    createdPayments += payments.length;
    perCity.push(`${city.name}: +${inserted.length} (now ${have + inserted.length}, target ${target})`);
  }

  const { count: completed } = await svc
    .from('bookings')
    .select('id', { count: 'exact', head: true })
    .in('status', ['completed', 'installed']);
  const { count: total } = await svc.from('bookings').select('id', { count: 'exact', head: true });

  console.log(perCity.join('\n'));
  console.log(`\nnew bookings          ${createdBookings}`);
  console.log(`new booking items     ${createdItems}`);
  console.log(`new payments          ${createdPayments}`);
  console.log(`completed jobs total  ${completed}`);
  console.log(`bookings total        ${total}`);
  console.log(`seeded account        ${DEMO_EMAIL}`);
}

main().catch((error) => {
  console.error(`map seed failed: ${error.message}`);
  process.exit(1);
});
