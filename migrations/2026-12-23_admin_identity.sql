-- Admin identity cleanup.
-- The Admin account is labelled "Admin" and is never created or assigned from
-- the staff screens. Developer stays a reserved account for local development.

UPDATE public.app_roles
   SET label = 'Admin'
 WHERE key = 'admin';

UPDATE public.app_roles
   SET is_creatable = false
 WHERE key IN ('admin', 'developer');
