#!/usr/bin/env node
/**
 * Seeds a demo customer with vehicles, addresses and one booking per installation
 * package, so the admin, technician and dashboard screens have something to show
 * in a fresh project. Totals come from the real services rows, never constants.
 *
 *   node scripts/seed-demo-bookings.mjs
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (read from the
 * environment first, then .env.local). Idempotent: rows are keyed by
 * bookings.metadata.demo_key and skipped when they already exist.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvLocal() {
  const file = join(root, '.env.local');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

loadEnvLocal();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

const svc = createClient(url, serviceKey, { auth: { persistSession: false } });
const DEMO_EMAIL = process.env.DEMO_CUSTOMER_EMAIL || 'demo.customer@mapmobile.co';
const DEMO_PASSWORD = process.env.DEMO_CUSTOMER_PASSWORD || 'DemoCustomer!2026';

// status / payment / offset (days from today) / payment method
const PLAN = [
  ['pending', 'unpaid', 2, 'now'],
  ['confirmed', 'unpaid', 3, 'arrival'],
  ['confirmed', 'partial', 4, 'now'],
  ['in_progress', 'partial', 0, 'now'],
  ['completed', 'paid', -5, 'now'],
  ['completed', 'paid', -9, 'now'],
  ['cancelled', 'unpaid', -12, 'now'],
  ['confirmed', 'paid', 6, 'now'],
];

const fail = (what, error) => { throw new Error(`${what}: ${error.message}`); };

async function ensureCustomer() {
  const { data: existing, error: listError } = await svc.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listError) fail('listUsers', listError);
  let user = existing.users.find((u) => u.email === DEMO_EMAIL);
  if (!user) {
    const { data, error } = await svc.auth.admin.createUser({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Demo Customer', role: 'customer' },
    });
    if (error) fail('createUser', error);
    user = data.user;
  }
  return user;
}

async function main() {
  const user = await ensureCustomer();
  console.log(`demo customer: ${DEMO_EMAIL} (${user.id})`);

  const { data: services, error: servicesError } = await svc
    .from('services')
    .select('id, name, base_price, estimated_time')
    .eq('active', true)
    .order('base_price', { ascending: false })
    .limit(PLAN.length);
  if (servicesError) fail('services', servicesError);
  if (!services.length) throw new Error('no services to book — run scripts/apply-seed.mjs first');

  let vehicle = (await svc.from('vehicles').select('id').eq('user_id', user.id).limit(1).maybeSingle()).data;
  if (!vehicle) {
    const { data, error } = await svc
      .from('vehicles')
      .insert({ user_id: user.id, year: 2019, make: 'Honda', model: 'Accord', type: 'Sedan' })
      .select()
      .single();
    if (error) fail('vehicle', error);
    vehicle = data;
  }
  const vehicleId = vehicle?.id ?? null;

  let address = (await svc.from('addresses').select('id').eq('user_id', user.id).eq('label', 'Home').maybeSingle()).data;
  if (!address) {
    const { data, error } = await svc
      .from('addresses')
      .insert({ user_id: user.id, street: '901 S Jason St', city: 'Denver', state: 'CO', zip_code: '80223', label: 'Home' })
      .select()
      .single();
    if (error) fail('address', error);
    address = data;
  }

  const { data: existing } = await svc.from('bookings').select('metadata');
  const seen = new Set((existing ?? []).map((b) => b.metadata?.demo_key).filter(Boolean));

  let created = 0;
  for (const [i, service] of services.entries()) {
    const [status, paymentStatus, offsetDays, paymentMethod] = PLAN[i] ?? PLAN[PLAN.length - 1];
    const demoKey = `demo-${service.id}`;
    if (seen.has(demoKey)) continue;

    const when = new Date();
    when.setDate(when.getDate() + offsetDays);
    when.setHours(9 + (i % 6), 0, 0, 0);

    const total = Number(service.base_price);
    const paid = paymentStatus === 'paid' ? total : paymentStatus === 'partial' ? Math.round(total * 0.5 * 100) / 100 : 0;

    const { data: booking, error } = await svc
      .from('bookings')
      .insert({
        user_id: user.id,
        vehicle_id: vehicleId ?? null,
        address_id: address?.id ?? null,
        service_id: service.id,
        status,
        payment_status: paymentStatus,
        payment_method: paymentMethod,
        service_address: '901 S Jason St, Denver, CO 80223',
        latitude: 39.6977,
        longitude: -104.9942,
        vehicle_year: 2019,
        vehicle_make: 'Honda',
        vehicle_model: 'Accord',
        install_type: service.name,
        booking_date: when.toISOString(),
        scheduled_time: `${String(when.getHours()).padStart(2, '0')}:00`,
        customer_legal_name: 'Demo Customer',
        customer_preferred_name: 'Demo',
        customer_email: DEMO_EMAIL,
        address_type: 'residential',
        business_install_authorized: false,
        tech_contact_phone: '303-555-0142',
        total_amount: total,
        paid_amount: paid,
        tax_amount: 0,
        fee_amount: 0,
        metadata: { demo_key: demoKey, seeded: true },
        created_at: new Date(Date.now() - (30 - i) * 86400000).toISOString(),
      })
      .select()
      .single();
    if (error) fail(`booking for ${service.name}`, error);

    const { error: itemError } = await svc
      .from('booking_items')
      .insert({ booking_id: booking.id, service_id: service.id, quantity: 1, price: total });
    if (itemError) fail('booking item', itemError);

    if (paid > 0) {
      await svc.from('payments').insert({
        booking_id: booking.id,
        amount: paid,
        status: 'SUCCEEDED',
        currency: 'usd',
        stripe_payment_id: `demo_${booking.id.slice(0, 8)}`,
      });
      await svc.from('booking_payments').insert({
        booking_id: booking.id,
        amount: paid,
        payment_method: paymentMethod,
        payment_type: paymentStatus === 'partial' ? 'deposit' : 'full',
        status: 'succeeded',
        notes: 'Seeded demo payment',
      });
    }
    created += 1;
  }

  const counts = await Promise.all([
    svc.from('bookings').select('id', { count: 'exact', head: true }),
    svc.from('bookings').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
    svc.from('payments').select('id', { count: 'exact', head: true }),
    svc.from('vehicles').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
  ]);

  console.log(`bookings created     ${created}`);
  console.log(`bookings total       ${counts[0].count} (demo customer: ${counts[1].count})`);
  console.log(`payments total       ${counts[2].count}`);
  console.log(`demo vehicles        ${counts[3].count}`);
  console.log(`login                ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

main().catch((error) => {
  console.error(`demo seed failed: ${error.message}`);
  process.exit(1);
});
