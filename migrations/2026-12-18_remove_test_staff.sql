-- Remove seeded test staff logins from a live database.
--
-- The test admin and technician were created by scripts/seed-test-profiles.mjs
-- with credentials in .env.local. They must not keep staff access in
-- production. Demote them to inactive customers, clear their technician access
-- codes, and make the owner account (mapmobilecodenver@gmail.com) the active
-- admin.
--
-- On a fresh database without these accounts every UPDATE matches zero rows.

UPDATE public.profiles
   SET role = 'customer',
       status = 'inactive',
       staff_removed_at = now(),
       access_code = NULL,
       map_id = NULL,
       updated_at = now()
 WHERE lower(email) IN (
   'admin@mapmobile.test',
   'development@mapmobile.test',
   'staff-test-admin-1794916615192@gmail.com',
   'staff-test-technician-1794916615192@gmail.com'
 );

-- Old client code could read the role from auth metadata, so clear it there too.
UPDATE auth.users
   SET raw_user_meta_data = jsonb_set(
         COALESCE(raw_user_meta_data, '{}'::jsonb),
         '{role}',
         to_jsonb('customer'::text),
         true
       )
 WHERE lower(email) IN (
   'admin@mapmobile.test',
   'development@mapmobile.test',
   'staff-test-admin-1794916615192@gmail.com',
   'staff-test-technician-1794916615192@gmail.com'
 );

-- Keep the site owner able to reach the admin console.
UPDATE public.profiles
   SET role = 'admin',
       status = 'active',
       staff_removed_at = NULL,
       updated_at = now()
 WHERE lower(email) = 'mapmobilecodenver@gmail.com';
