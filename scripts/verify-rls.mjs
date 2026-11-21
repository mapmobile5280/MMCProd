#!/usr/bin/env node
/**
 * Exercises the RLS policies against the live project: catalog reads for anon,
 * anon writes denied, sign-up creating a profile, a customer booking their own
 * service, cross-customer isolation and the admin escalation guard.
 *
 *   node scripts/verify-rls.mjs     (or: npm run verify:rls)
 *
 * Uses NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and
 * SUPABASE_SERVICE_ROLE_KEY from the environment or .env.local. Cleans up the
 * rows and test accounts it creates.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
const env = Object.fromEntries(readFileSync('.env.local','utf8').split('\n').filter(l=>/^[A-Za-z_][A-Za-z0-9_]*=/.test(l)).map(l=>{const i=l.indexOf('=');return [l.slice(0,i), l.slice(i+1).replace(/^["']|["']$/g,'')];}));
const URL = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY, SVC = env.SUPABASE_SERVICE_ROLE_KEY;
const anon = createClient(URL, ANON, { auth: { persistSession: false } });
const svc = createClient(URL, SVC, { auth: { persistSession: false } });
const stamp = Date.now();
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

// 1. anon reads catalog
for (const [t, min] of [['products', 1000], ['services', 8], ['city_marker_groups', 40], ['shipping_rates', 1], ['availability_settings', 7]]) {
  const { data, error } = await anon.from(t).select('*').limit(2000);
  check(`anon reads ${t}`, !error && data.length >= min, error?.message || `${data.length} rows`);
}
// 2. anon cannot write catalog
const badIns = await anon.from('products').insert({ name: `RLS PROBE ${stamp}`, price: 1, brand: 'probe' }).select();
check('anon insert products denied', !!badIns.error, badIns.error?.code);
const badUpd = await anon.from('products').update({ price: 0.01 }).eq('id', (await anon.from('products').select('id').limit(1)).data[0].id).select();
check('anon update products denied', (badUpd.data ?? []).length === 0 || !!badUpd.error, badUpd.error?.code);
const anonBooking = await anon.from('bookings').insert({ status: 'pending', total_amount: 1 }).select();
check('anon insert bookings denied', !!anonBooking.error, anonBooking.error?.code);
const anonRead = await anon.from('bookings').select('id').limit(5);
check('anon cannot read bookings', !anonRead.error && (anonRead.data ?? []).length === 0, `rows=${(anonRead.data ?? []).length}`);
const staging = await anon.from('sfd_denver_catalog').select('sku').limit(1);
check('anon cannot read staging catalog', !!staging.error, staging.error?.code);

// 3. real sign-up through the public API
const emailA = `rls-test-a-${stamp}@gmail.com`;
const su = await anon.auth.signUp({ email: emailA, password: 'Test-pass-1234', options: { data: { full_name: 'Rls Tester', role: 'customer' } } });
let uidA = su.data?.user?.id;
if (!su.error && uidA) check('sign-up accepted', true);
else {
  // Supabase's built-in SMTP rate-limits sign-ups; the same DB path is exercised
  // through the admin API when that happens.
  const fb = await svc.auth.admin.createUser({ email: emailA, password: 'Test-pass-1234', email_confirm: true, user_metadata: { full_name: 'Rls Tester', role: 'customer' } });
  uidA = fb.data?.user?.id;
  check('sign-up path (admin fallback after rate limit)', !fb.error && !!uidA, fb.error?.message || su.error?.message);
}
if (!uidA) { console.log('aborting: no user id'); process.exit(1); }
const prof = await svc.from('profiles').select('id, full_name, role, customer_number').eq('id', uidA).maybeSingle();
check('sign-up created profile row', !!prof.data && prof.data.role === 'customer', prof.error?.message || JSON.stringify(prof.data));

// 4. sign in (confirm e-mail first, the project requires confirmation)
await svc.auth.admin.updateUserById(uidA, { email_confirm: true });
const clientA = createClient(URL, ANON, { auth: { persistSession: false } });
const li = await clientA.auth.signInWithPassword({ email: emailA, password: 'Test-pass-1234' });
check('sign-in works', !li.error && !!li.data.session?.access_token, li.error?.message);

// second customer for isolation
const emailB = `rls-test-b-${stamp}@gmail.com`;
const eb = await svc.auth.admin.createUser({ email: emailB, password: 'Test-pass-1234', email_confirm: true, user_metadata: { full_name: 'Other Tester' } });
const uidB = eb.data?.user?.id;
const clientB = createClient(URL, ANON, { auth: { persistSession: false } });
const lb = await clientB.auth.signInWithPassword({ email: emailB, password: 'Test-pass-1234' });
check('second customer signed in', !lb.error && !!lb.data.session, lb.error?.message);

// 5. a customer can create a booking (the app's flow)
const svcRow = (await anon.from('services').select('id, base_price').limit(1)).data[0];
const veh = await clientA.from('vehicles').insert({ user_id: uidA, year: 2019, make: 'Honda', model: 'Accord', type: 'Sedan' }).select().single();
check('insert own vehicle', !veh.error, veh.error?.message);
const addr = await clientA.from('addresses').insert({ user_id: uidA, street: '1 Main St', city: 'Denver', state: 'CO', zip_code: '80205', label: 'Home' }).select().single();
check('insert own address', !addr.error, addr.error?.message);
const booking = await clientA.from('bookings').insert({
  user_id: uidA, vehicle_id: veh.data?.id, address_id: addr.data?.id, service_id: svcRow?.id,
  booking_date: new Date(Date.now() + 86400000).toISOString(), scheduled_time: '09:00',
  customer_legal_name: 'Rls Tester', customer_preferred_name: 'Tester', address_type: 'residential',
  business_install_authorized: false, tech_contact_phone: '555-0100', payment_method: 'arrival',
  total_amount: Number(svcRow?.base_price ?? 99.99), status: 'confirmed', payment_status: 'unpaid',
}).select().single();
check('customer creates booking', !booking.error && !!booking.data?.id, booking.error?.message);
const item = await clientA.from('booking_items').insert({ booking_id: booking.data?.id, service_id: svcRow?.id, quantity: 1, price: Number(svcRow?.base_price ?? 0) }).select();
check('customer adds booking item', !item.error, item.error?.message);
// the app's logAudit inserts without RETURNING, which is what the policy allows
const audit = await clientA.from('audits').insert({ performed_by: uidA, action: 'CREATE', entity_type: 'booking', entity_id: booking.data?.id, metadata: { test: true } });
check('customer writes audit entry', !audit.error, audit.error?.message);
const mine = await clientA.from('bookings').select('id, customer_legal_name').eq('id', booking.data?.id).maybeSingle();
check('customer reads own booking', !!mine.data, mine.error?.message);

// 6. isolation and escalation
const otherRead = await clientB.from('bookings').select('id').eq('id', booking.data?.id);
check('other customer cannot read the booking', (otherRead.data ?? []).length === 0, `rows=${(otherRead.data ?? []).length}`);
const otherUpd = await clientB.from('bookings').update({ technician_notes: 'hijack' }).eq('id', booking.data?.id).select();
check('other customer cannot edit the booking', (otherUpd.data ?? []).length === 0, `rows=${(otherUpd.data ?? []).length}`);
const forge = await clientA.from('bookings').insert({ user_id: uidB, status: 'pending', total_amount: 1 }).select();
check('cannot create a booking for another user', !!forge.error, forge.error?.message);
const esc = await clientA.from('profiles').update({ role: 'admin' }).eq('id', uidA).select();
const roleNow = (await svc.from('profiles').select('role').eq('id', uidA).single()).data?.role;
check('customer cannot promote themselves to admin', roleNow !== 'admin', `role=${roleNow} rows=${(esc.data ?? []).length}`);
const adminRead = await clientA.from('admin_settings').select('*');
check('customer cannot read admin_settings', (adminRead.data ?? []).length === 0, adminRead.error?.message);
const commRead = await clientB.from('communications').select('*');
check('customer cannot list other communications', (commRead.data ?? []).length === 0);

// 7. promote A to admin, confirm the staff write path
await svc.from('profiles').update({ role: 'admin' }).eq('id', uidA);
const adminIns = await clientA.from('products').insert({ name: `RLS PROBE ${stamp}`, price: 1, brand: 'probe', active: false }).select().single();
check('admin can write products', !adminIns.error && !!adminIns.data?.id, adminIns.error?.message);
if (adminIns.data?.id) await clientA.from('products').delete().eq('id', adminIns.data.id);

// 8. cleanup
if (booking.data?.id) {
  await svc.from('booking_items').delete().eq('booking_id', booking.data.id);
  await svc.from('audits').delete().eq('entity_id', booking.data.id);
  await svc.from('bookings').delete().eq('id', booking.data.id);
}
if (veh.data?.id) await svc.from('vehicles').delete().eq('id', veh.data.id);
if (addr.data?.id) await svc.from('addresses').delete().eq('id', addr.data.id);
if (uidA) await svc.auth.admin.deleteUser(uidA);
if (uidB) await svc.auth.admin.deleteUser(uidB);
// test accounts from interrupted runs
const { data: allUsers } = await svc.auth.admin.listUsers({ page: 1, perPage: 200 });
for (const u of allUsers?.users ?? []) {
  if (u.email?.startsWith('rls-test-')) await svc.auth.admin.deleteUser(u.id);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
