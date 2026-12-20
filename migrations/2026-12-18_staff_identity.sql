-- Staff identity rules for the live database.
--
-- 1. Staff accounts use the company work domain (@mapmobileco.com), except the
--    two owner-approved accounts: admin@mapmobile.admin and dev@mapmobile.dev.
-- 2. The old Gmail owner profile was a Google account. It becomes a customer;
--    staff sign in with their work email and password only.
-- 3. A database trigger refuses any staff role on an unapproved email address.

CREATE OR REPLACE FUNCTION public.is_allowed_staff_email(candidate text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT lower(trim(coalesce(candidate, ''))) IN (
               'admin@mapmobile.admin',
               'dev@mapmobile.dev'
           )
        OR lower(trim(coalesce(candidate, ''))) ~ '^[a-z0-9._%+-]+@mapmobileco\.com$';
$$;

CREATE OR REPLACE FUNCTION public.enforce_staff_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.role IN (
        'admin', 'manager', 'executive', 'hr', 'salesperson', 'technician', 'suspended'
    ) AND NOT public.is_allowed_staff_email(NEW.email) THEN
        RAISE EXCEPTION 'Staff role % requires an approved staff email address', NEW.role
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_staff_email_guard ON public.profiles;
CREATE TRIGGER profiles_staff_email_guard
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.enforce_staff_email();

-- Google accounts are customer accounts. Remove the old Gmail admin access.
UPDATE public.profiles
   SET role = 'customer',
       status = 'active',
       staff_removed_at = now(),
       access_code = NULL,
       map_id = NULL,
       updated_at = now()
 WHERE lower(email) = 'mapmobilecodenver@gmail.com'
   AND role <> 'customer';

UPDATE auth.users
   SET raw_user_meta_data = jsonb_set(
         COALESCE(raw_user_meta_data, '{}'::jsonb),
         '{role}',
         to_jsonb('customer'::text),
         true
       )
 WHERE lower(email) = 'mapmobilecodenver@gmail.com';
