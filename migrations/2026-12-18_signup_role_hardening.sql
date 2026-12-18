-- Close the live signup role escalation now, without changing the booking
-- policies that the old /book page still needs until the next deploy.
--
-- 1. Self-signup always creates a customer profile.
-- 2. A signed-in user can only insert a customer profile row.
-- 3. Drop a legacy public read policy that exposed every profile.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    full_name text := COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '');
    first     text := split_part(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''), ' ', 1);
    last      text := NULLIF(substr(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''), strpos(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '') || ' ', ' ') + 1), '');
    role_val  text := 'customer';
    cust_no   text := 'C-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(NEW.id::text, 1, 6));
BEGIN
    EXECUTE format(
        'INSERT INTO public.profiles (id, email, full_name, first_name, last_name, role, status, customer_number)
         VALUES (%L, %L, %L, %L, %L, %L, %L, %L) ON CONFLICT (id) DO NOTHING',
        NEW.id::text, NEW.email, full_name, first, last, role_val, 'active', cust_no);
    RETURN NEW;
END $$;

DROP POLICY IF EXISTS "Public Read Profiles" ON public.profiles;
DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (id::text = auth.uid()::text AND role = 'customer');
