-- Stripe hardening: close the browser-side money tamper and signup role hole.
--
-- Apply this WITH the deploy that moves /book to the server-priced checkout.
-- The old /book page inserts bookings and booking_items from the browser, so
-- dropping those INSERT policies before that page is replaced would break new
-- bookings. Run inside a maintenance window right after the new build is live.
--
-- Also folded into rls_policies.sql for fresh databases.

-- 1. Self-signup always creates a customer. user_metadata.role is controlled
--    by whoever creates the account and must never choose a staff role.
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

-- 2. A signed-in customer can only create a customer profile row, never a
--    staff profile row. Also drop a legacy public read policy if present.
DROP POLICY IF EXISTS "Public Read Profiles" ON public.profiles;
DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (id::text = auth.uid()::text AND role = 'customer');

-- 3. Bookings and booking items are written only by the server, which prices
--    every line from the catalog. Customers keep read access via
--    bookings_select and booking_items_select.
DROP POLICY IF EXISTS bookings_insert_self ON public.bookings;
DROP POLICY IF EXISTS bookings_update_self ON public.bookings;

DROP POLICY IF EXISTS booking_items_access ON public.booking_items;
DROP POLICY IF EXISTS booking_items_select ON public.booking_items;
CREATE POLICY booking_items_select ON public.booking_items
    FOR SELECT TO authenticated
    USING (public.is_staff() OR EXISTS (
        SELECT 1 FROM public.bookings b
         WHERE b.id = booking_items.booking_id AND b.user_id::text = auth.uid()::text));
DROP POLICY IF EXISTS booking_items_staff_write ON public.booking_items;
CREATE POLICY booking_items_staff_write ON public.booking_items
    FOR ALL TO authenticated
    USING (public.is_staff())
    WITH CHECK (public.is_staff());
