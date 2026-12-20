#!/usr/bin/env node
/**
 * Seeds the test staff logins used by the technician hub and the admin panel:
 * one `admin` profile and one `development` (technician) profile.
 *
 *   node scripts/seed-test-profiles.mjs
 *
 * Credentials come from .env.local (ADMIN_* and DEVELOPMENT_*), so the values
 * never live in this file. Idempotent: existing auth users keep their id and
 * get their password and profile row refreshed.
 *
 * These are known test credentials, so seeding is opt-in: pass
 * ALLOW_TEST_PROFILES=1 for a local database. Never run it against the public
 * site — an admin login whose password is in a document is an open door.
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

if (process.env.ALLOW_TEST_PROFILES !== '1') {
  console.error(
    'Refusing to create test staff logins on this database.\n' +
      'Pass ALLOW_TEST_PROFILES=1 when you mean to (local development only).'
  );
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

const svc = createClient(url, serviceKey, { auth: { persistSession: false } });

const PROFILES = [
  {
    label: 'admin',
    role: 'admin',
    accessLevel: 3,
    fullName: 'Test Admin',
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
    mapId: process.env.ADMIN_MAP_ID,
    accessCode: process.env.ADMIN_ACCESS_CODE,
  },
  {
    label: 'development',
    role: 'developer',
    accessLevel: 3,
    fullName: 'Test Development',
    email: process.env.DEVELOPMENT_EMAIL,
    password: process.env.DEVELOPMENT_PASSWORD,
    mapId: process.env.DEVELOPMENT_MAP_ID,
    accessCode: process.env.DEVELOPMENT_ACCESS_CODE,
  },
];

const fail = (what, error) => {
  throw new Error(`${what}: ${error.message}`);
};

async function ensureAuthUser(profile) {
  const { data: list, error: listError } = await svc.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listError) fail('listUsers', listError);

  const found = list.users.find((u) => u.email?.toLowerCase() === profile.email.toLowerCase());
  if (found) {
    const { error } = await svc.auth.admin.updateUserById(found.id, {
      password: profile.password,
      email_confirm: true,
      user_metadata: { full_name: profile.fullName, role: profile.role },
    });
    if (error) fail(`update ${profile.label}`, error);
    return found;
  }

  const { data, error } = await svc.auth.admin.createUser({
    email: profile.email,
    password: profile.password,
    email_confirm: true,
    user_metadata: { full_name: profile.fullName, role: profile.role },
  });
  if (error) fail(`create ${profile.label}`, error);
  return data.user;
}

async function upsertProfile(profile, user) {
  const { error } = await svc.from('profiles').upsert(
    {
      id: user.id,
      email: profile.email,
      first_name: profile.fullName.split(' ')[0],
      last_name: profile.fullName.split(' ').slice(1).join(' '),
      full_name: profile.fullName,
      map_id: profile.mapId,
      access_code: profile.accessCode,
      role: profile.role,
      access_level: profile.accessLevel,
      status: 'active',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) fail(`profile ${profile.label}`, error);
}

async function main() {
  for (const profile of PROFILES) {
    const missing = ['email', 'password', 'mapId', 'accessCode'].filter((field) => !profile[field]);
    if (missing.length) {
      throw new Error(`${profile.label} profile is missing ${missing.join(', ')} in .env.local`);
    }

    const user = await ensureAuthUser(profile);
    await upsertProfile(profile, user);

    console.log(
      `${profile.label.padEnd(12)} role=${profile.role.padEnd(11)} map=${profile.mapId} code=${profile.accessCode} login=${profile.email}`
    );
  }
  console.log('test profiles seeded');
}

main().catch((error) => {
  console.error(`seed failed: ${error.message}`);
  process.exit(1);
});
