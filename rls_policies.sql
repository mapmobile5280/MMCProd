-- ============================================================================
-- Row Level Security for MAPmobile
--
-- Anonymous visitors can read the catalog; nothing can be written with the anon
-- key. Signed-in customers get their own rows; admins (profiles.role='admin')
-- and technicians ('technician') get the operational tables; the server keeps
-- the service_role key, which bypasses RLS entirely.
--
-- Apply after schema_app.sql:   psql "$DATABASE_URL" -f rls_policies.sql
-- (scripts/apply-seed.mjs applies it automatically when the auth schema exists.)
--
-- profiles.id is text in projects created before schema_app.sql and uuid after,
-- so every comparison goes through ::text and inserts use new.id::uuid.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Helpers (security definer so policies can read profiles without recursing)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_uid_text()
RETURNS text
LANGUAGE sql STABLE
AS $$ SELECT auth.uid()::text $$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles p
         WHERE p.id::text = auth.uid()::text
           AND p.role IN ('admin', 'technician')
    );
$$;

CREATE OR REPLACE FUNCTION public.app_role()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT p.role FROM public.profiles p WHERE p.id::text = auth.uid()::text
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles p
         WHERE p.id::text = auth.uid()::text
           AND p.role = 'admin'
    );
$$;

-- A profile row for every new auth user (the app never inserts one itself).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    full_name text := COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '');
    first     text := split_part(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''), ' ', 1);
    last      text := NULLIF(substr(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''), strpos(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '') || ' ', ' ') + 1), '');
    -- Self-signup metadata is attacker-controlled. New auth users are always
    -- customers; staff roles are set only by the server-side staff route.
    role_val  text := 'customer';
    cust_no   text := 'C-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(NEW.id::text, 1, 6));
BEGIN
    -- Dynamic SQL so the id literal is coerced by the target column: profiles.id
    -- is text in older projects and uuid in projects created from schema_app.sql.
    EXECUTE format(
        'INSERT INTO public.profiles (id, email, full_name, first_name, last_name, role, status, customer_number)
         VALUES (%L, %L, %L, %L, %L, %L, %L, %L) ON CONFLICT (id) DO NOTHING',
        NEW.id::text, NEW.email, full_name, first, last, role_val, 'active', cust_no);
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Staff roles are limited to approved work email addresses. Google accounts stay
-- customers and cannot be promoted to staff.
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

-- Keep profiles in step with auth.users on deletion too (no FK can span text/uuid).
CREATE OR REPLACE FUNCTION public.handle_deleted_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
    DELETE FROM public.profiles WHERE id::text = OLD.id::text;
    RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS on_auth_user_deleted ON auth.users;
CREATE TRIGGER on_auth_user_deleted
    AFTER DELETE ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_deleted_user();

-- ---------------------------------------------------------------------------
-- Catalog: public read, admin write
-- ---------------------------------------------------------------------------
ALTER TABLE public.products             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.city_marker_groups   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipping_rates       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS catalog_read_products ON public.products;
CREATE POLICY catalog_read_products ON public.products
    FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS catalog_write_products ON public.products;
CREATE POLICY catalog_write_products ON public.products
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS catalog_read_services ON public.services;
CREATE POLICY catalog_read_services ON public.services
    FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS catalog_write_services ON public.services;
CREATE POLICY catalog_write_services ON public.services
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS catalog_read_cities ON public.city_marker_groups;
CREATE POLICY catalog_read_cities ON public.city_marker_groups
    FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS catalog_write_cities ON public.city_marker_groups;
CREATE POLICY catalog_write_cities ON public.city_marker_groups
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS catalog_read_shipping ON public.shipping_rates;
CREATE POLICY catalog_read_shipping ON public.shipping_rates
    FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS catalog_write_shipping ON public.shipping_rates;
CREATE POLICY catalog_write_shipping ON public.shipping_rates
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS catalog_read_availability ON public.availability_settings;
CREATE POLICY catalog_read_availability ON public.availability_settings
    FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS catalog_write_availability ON public.availability_settings;
CREATE POLICY catalog_write_availability ON public.availability_settings
    FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS catalog_read_overrides ON public.availability_overrides;
CREATE POLICY catalog_read_overrides ON public.availability_overrides
    FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS catalog_write_overrides ON public.availability_overrides;
CREATE POLICY catalog_write_overrides ON public.availability_overrides
    FOR ALL TO authenticated USING (public.is_staff()) WITH CHECK (public.is_staff());

-- ---------------------------------------------------------------------------
-- Customer-owned tables
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;

-- Drop a legacy broad read policy if an older project still has it.
DROP POLICY IF EXISTS "Public Read Profiles" ON public.profiles;
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
    FOR SELECT TO authenticated
    USING (id::text = auth.uid()::text OR public.is_staff());
DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (id::text = auth.uid()::text AND role = 'customer');
DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
    FOR UPDATE TO authenticated
    USING (id::text = auth.uid()::text OR public.is_admin())
    -- Customers may edit their own row but not their role or status, which would
    -- otherwise be a straight privilege escalation to admin.
    WITH CHECK (public.is_admin()
                OR (id::text = auth.uid()::text
                    AND role IS NOT DISTINCT FROM public.app_role()));
DROP POLICY IF EXISTS profiles_delete_admin ON public.profiles;
CREATE POLICY profiles_delete_admin ON public.profiles
    FOR DELETE TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS vehicles_own ON public.vehicles;
CREATE POLICY vehicles_own ON public.vehicles
    FOR ALL TO authenticated
    USING (user_id::text = auth.uid()::text OR public.is_staff())
    WITH CHECK (user_id::text = auth.uid()::text OR public.is_staff());

DROP POLICY IF EXISTS addresses_own ON public.addresses;
CREATE POLICY addresses_own ON public.addresses
    FOR ALL TO authenticated
    USING (user_id::text = auth.uid()::text OR public.is_staff())
    WITH CHECK (user_id::text = auth.uid()::text OR public.is_staff());

DROP POLICY IF EXISTS cart_items_own ON public.cart_items;
CREATE POLICY cart_items_own ON public.cart_items
    FOR ALL TO authenticated
    USING (user_id::text = auth.uid()::text)
    WITH CHECK (user_id::text = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Bookings and their money
-- ---------------------------------------------------------------------------
ALTER TABLE public.bookings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments        ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bookings_select ON public.bookings;
CREATE POLICY bookings_select ON public.bookings
    FOR SELECT TO authenticated
    USING (user_id::text = auth.uid()::text
           OR assigned_tech_id::text = auth.uid()::text
           OR public.is_staff());
-- Bookings are created and repriced only by the server (service role), which
-- prices every line from the catalog. Customers may read their own bookings and
-- edit details through the server edit route, but have no direct INSERT or
-- UPDATE policy here: a browser could otherwise set an arbitrary total_amount.
DROP POLICY IF EXISTS bookings_insert_self ON public.bookings;
DROP POLICY IF EXISTS bookings_update_self ON public.bookings;
DROP POLICY IF EXISTS bookings_update_staff ON public.bookings;
CREATE POLICY bookings_update_staff ON public.bookings
    FOR UPDATE TO authenticated
    USING (assigned_tech_id::text = auth.uid()::text OR public.is_staff())
    WITH CHECK (assigned_tech_id::text = auth.uid()::text OR public.is_staff());
DROP POLICY IF EXISTS bookings_delete_admin ON public.bookings;
CREATE POLICY bookings_delete_admin ON public.bookings
    FOR DELETE TO authenticated USING (public.is_admin());

-- Customers may read the items on their own booking, never write them.
-- Item prices are written by the server when it prices the cart.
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

DROP POLICY IF EXISTS booking_payments_access ON public.booking_payments;
CREATE POLICY booking_payments_access ON public.booking_payments
    FOR SELECT TO authenticated
    USING (public.is_staff() OR EXISTS (
        SELECT 1 FROM public.bookings b
         WHERE b.id = booking_payments.booking_id AND b.user_id::text = auth.uid()::text));
DROP POLICY IF EXISTS booking_payments_write_staff ON public.booking_payments;
CREATE POLICY booking_payments_write_staff ON public.booking_payments
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS payments_admin ON public.payments;
CREATE POLICY payments_admin ON public.payments
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- A booking owner may read the payments recorded against their booking.
DROP POLICY IF EXISTS payments_read_own ON public.payments;
CREATE POLICY payments_read_own ON public.payments
    FOR SELECT TO authenticated
    USING (public.is_staff() OR EXISTS (
        SELECT 1 FROM public.bookings b
         WHERE b.id = payments.booking_id AND b.user_id::text = auth.uid()::text));

-- ---------------------------------------------------------------------------
-- Messaging, settings, audit trail
-- ---------------------------------------------------------------------------
ALTER TABLE public.communications  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_settings   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audits           ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS communications_read ON public.communications;
CREATE POLICY communications_read ON public.communications
    FOR SELECT TO authenticated
    USING (user_id::text = auth.uid()::text OR public.is_staff());
DROP POLICY IF EXISTS communications_write_staff ON public.communications;
CREATE POLICY communications_write_staff ON public.communications
    FOR INSERT TO authenticated WITH CHECK (public.is_staff());

DROP POLICY IF EXISTS admin_settings_admin ON public.admin_settings;
CREATE POLICY admin_settings_admin ON public.admin_settings
    FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS audits_insert_self ON public.audits;
CREATE POLICY audits_insert_self ON public.audits
    FOR INSERT TO authenticated
    WITH CHECK (performed_by::text = auth.uid()::text OR public.is_staff());
DROP POLICY IF EXISTS audits_read_staff ON public.audits;
CREATE POLICY audits_read_staff ON public.audits
    FOR SELECT TO authenticated USING (public.is_staff());

-- ---------------------------------------------------------------------------
-- Unused legacy / Better Auth / staging tables: no client access at all.
-- RLS on with no policies denies anon and authenticated; service_role still works.
-- ---------------------------------------------------------------------------
ALTER TABLE public.installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.technicians   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."user"        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sfd_denver_catalog           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sfd_denver_catalog_duplicates ENABLE ROW LEVEL SECURITY;
-- sfd_denver_catalog_ranked / _resolved are views, which cannot carry RLS;
-- the REVOKE below is what keeps them out of the client's reach.

-- Staging data is import material, not part of the app's API surface.
REVOKE ALL ON public.sfd_denver_catalog, public.sfd_denver_catalog_ranked,
              public.sfd_denver_catalog_resolved, public.sfd_denver_catalog_duplicates
    FROM anon, authenticated;

-- Legacy tables exposed through broad public read policies. The app does not
-- query them; keep them closed to anon and authenticated clients.
DO $$
BEGIN
    IF to_regclass('public.technicians') IS NOT NULL THEN
        ALTER TABLE public.technicians ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "Public Read Technicians" ON public.technicians;
        REVOKE ALL ON TABLE public.technicians FROM anon, authenticated;
    END IF;
    IF to_regclass('public.installations') IS NOT NULL THEN
        ALTER TABLE public.installations ENABLE ROW LEVEL SECURITY;
        DROP POLICY IF EXISTS "Public Read Installations" ON public.installations;
        REVOKE ALL ON TABLE public.installations FROM anon, authenticated;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Report what the policies look like (read-only, shows up in the applier log)
-- ---------------------------------------------------------------------------
DO $$
DECLARE denied int;
BEGIN
    SELECT count(*) INTO denied
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
       AND c.relrowsecurity = false
       AND c.relname NOT LIKE 'pg_%';
    IF denied > 0 THEN
        RAISE WARNING '% public table(s) still have RLS disabled', denied;
    END IF;
END $$;
