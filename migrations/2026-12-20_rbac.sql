-- ============================================================================
-- Role-based access control (RBAC)
--
-- Tables:
--   app_roles          role catalogue (rank, staff/console/full-access flags)
--   permissions        every protected tool/action in the app
--   role_permissions   role -> permission with the minimum access level (1-3)
--
-- An individual's role and access level live on public.profiles:
--   profiles.role          key in app_roles
--   profiles.access_level  1 view/basic, 2 create/operate, 3 manage/approve
--
-- Server routes check permissions with src/lib/rbac-server.ts. Database RLS
-- checks the same permission table through public.has_permission().
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_roles (
    key            text PRIMARY KEY,
    label          text NOT NULL,
    sort_order     integer NOT NULL DEFAULT 0,
    is_staff       boolean NOT NULL DEFAULT true,
    is_console     boolean NOT NULL DEFAULT true,
    is_full_access boolean NOT NULL DEFAULT false,
    is_creatable   boolean NOT NULL DEFAULT false,
    description    text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.permissions (
    key         text PRIMARY KEY,
    module      text NOT NULL,
    label       text NOT NULL,
    description text,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
    role           text NOT NULL REFERENCES public.app_roles(key) ON DELETE CASCADE,
    permission_key text NOT NULL REFERENCES public.permissions(key) ON DELETE CASCADE,
    min_level      smallint NOT NULL DEFAULT 1 CHECK (min_level BETWEEN 1 AND 3),
    created_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (role, permission_key)
);

ALTER TABLE public.app_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rbac_read_roles ON public.app_roles;
CREATE POLICY rbac_read_roles ON public.app_roles
    FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS rbac_read_permissions ON public.permissions;
CREATE POLICY rbac_read_permissions ON public.permissions
    FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS rbac_read_role_permissions ON public.role_permissions;
CREATE POLICY rbac_read_role_permissions ON public.role_permissions
    FOR SELECT TO authenticated USING (true);

REVOKE ALL ON public.app_roles, public.permissions, public.role_permissions FROM anon;
GRANT SELECT ON public.app_roles, public.permissions, public.role_permissions TO authenticated;
GRANT ALL ON public.app_roles, public.permissions, public.role_permissions TO service_role;

-- ---------------------------------------------------------------------------
-- Seed roles
-- ---------------------------------------------------------------------------
INSERT INTO public.app_roles (key, label, sort_order, is_staff, is_console, is_full_access, is_creatable, description)
VALUES
    ('customer',    'Customer',        0, false, false, false, false, 'Customer account with self-service access only'),
    ('suspended',   'Suspended',       0, false, false, false, false, 'Staff account suspended from all tools'),
    ('technician',  'Installer (Tech)',1, true,  false, false, true,  'Installer tools and assigned jobs'),
    ('salesperson', 'Sales',           2, true,  true,  false, true,  'Counter sales, customers and job console'),
    ('manager',     'Manager',         3, true,  true,  false, true,  'Store and installation management'),
    ('supervisor',  'Supervisor',      4, true,  true,  false, true,  'Shift and team supervision'),
    ('operations',  'Operations',      5, true,  true,  false, true,  'Highest operational role across all stores'),
    ('admin',       'Admin Operations',6, true,  true,  true,  true,  'Full system access'),
    ('developer',   'Developer',       7, true,  true,  true,  false, 'Owner developer account with full system access')
ON CONFLICT (key) DO UPDATE SET
    label = EXCLUDED.label,
    sort_order = EXCLUDED.sort_order,
    is_staff = EXCLUDED.is_staff,
    is_console = EXCLUDED.is_console,
    is_full_access = EXCLUDED.is_full_access,
    is_creatable = EXCLUDED.is_creatable,
    description = EXCLUDED.description,
    updated_at = now();

-- ---------------------------------------------------------------------------
-- Seed permissions
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (key, module, label, description)
SELECT v.key, split_part(v.key, '.', 1), v.label, v.label
FROM (VALUES
    ('dashboard.view', 'View console dashboard'),
    ('appointments.view', 'View appointments'),
    ('appointments.manage', 'Edit, reschedule and cancel appointments'),
    ('appointments.notify', 'Send appointment updates'),
    ('appointments.charge_fee', 'Charge late-change or restocking fees'),
    ('products.view', 'View products'),
    ('products.manage', 'Create, edit and delete products'),
    ('installations.view', 'View installations'),
    ('installations.manage', 'Edit installations'),
    ('install_views.view', 'View install photos'),
    ('install_views.manage', 'Add and edit install photos and notes'),
    ('staff.view', 'View staff'),
    ('staff.create', 'Create staff accounts'),
    ('staff.manage', 'Change staff role, access level and archive'),
    ('staff.erp_credentials', 'Manage ERP terminal credentials'),
    ('audits.view', 'View audit trail'),
    ('customers.view', 'View customers'),
    ('customers.manage', 'Edit customers'),
    ('job_console.view', 'Open job console'),
    ('job_console.manage', 'Record payments, assign jobs and update sales'),
    ('job_console.refund', 'Issue refunds'),
    ('job_console.credit', 'Issue store credit and gift cards'),
    ('promos.view', 'View promo codes'),
    ('promos.manage', 'Create and edit promo codes'),
    ('messages.view', 'View customer messages'),
    ('messages.send', 'Send customer messages'),
    ('site.view', 'View site settings'),
    ('site.manage', 'Edit site settings and catalog'),
    ('live_orders.view', 'View live orders'),
    ('live_orders.manage', 'Manage live orders'),
    ('diagnostics.view', 'View system diagnostics'),
    ('erp.access', 'Open Retail ERP'),
    ('tech.access', 'Open the installer tech hub'),
    ('tech.jobs.update', 'Accept, start, arrive and complete assigned jobs'),
    ('tech.payments.charge', 'Charge an additional amount on a job'),
    ('tech.location', 'Share installer location for active jobs'),
    ('jobs.manage', 'Assign and dispatch jobs'),
    ('jobs.override', 'Override job state'),
    ('jobs.force_complete', 'Force-complete a job'),
    ('bookings.communicate', 'Call, message and radio customers'),
    ('bookings.track', 'Share and view live tracking'),
    ('system.admin', 'System administration')
) AS v(key, label)
ON CONFLICT (key) DO UPDATE SET
    module = EXCLUDED.module,
    label = EXCLUDED.label,
    description = EXCLUDED.description;

-- ---------------------------------------------------------------------------
-- Seed role -> permission matrix (minimum access level)
-- ---------------------------------------------------------------------------
DELETE FROM public.role_permissions WHERE role IN ('customer', 'suspended');

-- Installer (Tech)
INSERT INTO public.role_permissions (role, permission_key, min_level) VALUES
    ('technician', 'tech.access', 1),
    ('technician', 'tech.jobs.update', 1),
    ('technician', 'tech.location', 1),
    ('technician', 'tech.payments.charge', 2),
    ('technician', 'bookings.communicate', 1),
    ('technician', 'bookings.track', 1)
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;

-- Sales
INSERT INTO public.role_permissions (role, permission_key, min_level) VALUES
    ('salesperson', 'dashboard.view', 1),
    ('salesperson', 'appointments.view', 1),
    ('salesperson', 'appointments.manage', 2),
    ('salesperson', 'appointments.notify', 2),
    ('salesperson', 'products.view', 1),
    ('salesperson', 'customers.view', 1),
    ('salesperson', 'customers.manage', 2),
    ('salesperson', 'job_console.view', 1),
    ('salesperson', 'job_console.manage', 1),
    ('salesperson', 'job_console.refund', 3),
    ('salesperson', 'job_console.credit', 3),
    ('salesperson', 'promos.view', 1),
    ('salesperson', 'promos.manage', 2),
    ('salesperson', 'messages.view', 1),
    ('salesperson', 'messages.send', 2),
    ('salesperson', 'erp.access', 1),
    ('salesperson', 'bookings.communicate', 1),
    ('salesperson', 'bookings.track', 1)
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;

-- Manager inherits Sales, then adds store/installation management.
DELETE FROM public.role_permissions WHERE role = 'salesperson' AND permission_key = 'site.view';
INSERT INTO public.role_permissions (role, permission_key, min_level)
SELECT 'manager', permission_key, min_level FROM public.role_permissions WHERE role = 'salesperson'
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;

INSERT INTO public.role_permissions (role, permission_key, min_level) VALUES
    ('manager', 'appointments.charge_fee', 3),
    ('manager', 'products.manage', 2),
    ('manager', 'installations.view', 1),
    ('manager', 'installations.manage', 2),
    ('manager', 'install_views.view', 1),
    ('manager', 'install_views.manage', 2),
    ('manager', 'staff.view', 1),
    ('manager', 'staff.create', 3),
    ('manager', 'staff.manage', 3),
    ('manager', 'audits.view', 1),
    ('manager', 'live_orders.view', 1),
    ('manager', 'live_orders.manage', 2),
    ('manager', 'site.view', 1),
    ('manager', 'site.manage', 2),
    ('manager', 'tech.access', 1),
    ('manager', 'tech.jobs.update', 1),
    ('manager', 'tech.payments.charge', 2),
    ('manager', 'jobs.manage', 2),
    ('manager', 'jobs.force_complete', 3)
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;

-- Supervisor inherits Manager, then adds job override.
INSERT INTO public.role_permissions (role, permission_key, min_level)
SELECT 'supervisor', permission_key, min_level FROM public.role_permissions WHERE role = 'manager'
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;

INSERT INTO public.role_permissions (role, permission_key, min_level) VALUES
    ('supervisor', 'jobs.override', 2)
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;

-- Operations has every operational permission except system administration.
DELETE FROM public.role_permissions WHERE role = 'operations';
INSERT INTO public.role_permissions (role, permission_key, min_level)
SELECT
    'operations',
    key,
    CASE
        WHEN key ~ '(^|\.)view$'
          OR key IN ('tech.access', 'tech.location', 'bookings.communicate', 'bookings.track', 'erp.access')
            THEN 1
        WHEN key IN (
            'staff.create', 'staff.manage', 'staff.erp_credentials',
            'job_console.refund', 'job_console.credit', 'appointments.charge_fee',
            'jobs.force_complete', 'diagnostics.view'
        )
            THEN 3
        ELSE 2
    END
FROM public.permissions
WHERE key <> 'system.admin'
ON CONFLICT (role, permission_key) DO UPDATE SET min_level = EXCLUDED.min_level;

-- Admin Operations and Developer have full access. Their server check also
-- short-circuits through app_roles.is_full_access, but the rows are seeded so
-- the matrix is complete and inspectable in SQL.
DELETE FROM public.role_permissions WHERE role IN ('admin', 'developer');
INSERT INTO public.role_permissions (role, permission_key, min_level)
SELECT r.key, p.key, 1
FROM public.app_roles r
CROSS JOIN public.permissions p
WHERE r.key IN ('admin', 'developer');

-- ---------------------------------------------------------------------------
-- Individual role + access level on profiles
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'access_level'
    ) THEN
        ALTER TABLE public.profiles ADD COLUMN access_level smallint NOT NULL DEFAULT 1;
        -- Existing staff keep their previous full tools until an admin adjusts them.
        UPDATE public.profiles
           SET access_level = 3
         WHERE role IN ('admin', 'manager', 'executive', 'hr', 'salesperson', 'technician',
                        'supervisor', 'operations', 'developer');
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_access_level_check'
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_access_level_check CHECK (access_level BETWEEN 1 AND 3);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS profiles_access_level_idx ON public.profiles (access_level);

-- Map old role names from the first staff model onto the new hierarchy.
UPDATE public.profiles SET role = 'manager' WHERE role = 'hr';
UPDATE public.profiles SET role = 'supervisor' WHERE role = 'executive';

-- The dev owner account is the hidden full-access Developer role.
UPDATE public.profiles
   SET role = 'developer', access_level = 3, updated_at = now()
 WHERE lower(email) = 'dev@mapmobile.dev';

-- Admin Operations always has full access.
UPDATE public.profiles
   SET role = 'admin', access_level = 3, updated_at = now()
 WHERE lower(email) = 'admin@mapmobile.admin' AND role <> 'developer';

-- ---------------------------------------------------------------------------
-- Permission helpers used by RLS
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_access_level()
RETURNS smallint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT COALESCE(
        (SELECT COALESCE(p.access_level, 3)::smallint
           FROM public.profiles p
          WHERE p.id::text = auth.uid()::text),
        1
    );
$$;

CREATE OR REPLACE FUNCTION public.has_permission(p_permission text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.profiles p
          JOIN public.app_roles r ON r.key = p.role
         WHERE p.id::text = auth.uid()::text
           AND p.staff_removed_at IS NULL
           AND COALESCE(p.status, 'active') = 'active'
           AND r.is_staff
           AND (
               r.is_full_access
               OR EXISTS (
                   SELECT 1
                     FROM public.role_permissions rp
                    WHERE rp.role = p.role
                      AND rp.permission_key = p_permission
                      AND rp.min_level <= COALESCE(p.access_level, 3)
               )
           )
    );
$$;

CREATE OR REPLACE FUNCTION public.get_my_permissions()
RETURNS TABLE (permission_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT p.key
      FROM public.profiles pr
      JOIN public.app_roles r ON r.key = pr.role
      JOIN public.permissions p ON true
     WHERE pr.id::text = auth.uid()::text
       AND pr.staff_removed_at IS NULL
       AND COALESCE(pr.status, 'active') = 'active'
       AND r.is_staff
       AND (
           r.is_full_access
           OR EXISTS (
               SELECT 1 FROM public.role_permissions rp
                WHERE rp.role = pr.role
                  AND rp.permission_key = p.key
                  AND rp.min_level <= COALESCE(pr.access_level, 3)
           )
       );
$$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.profiles p
          JOIN public.app_roles r ON r.key = p.role
         WHERE p.id::text = auth.uid()::text
           AND p.staff_removed_at IS NULL
           AND COALESCE(p.status, 'active') = 'active'
           AND r.is_staff
    );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.profiles p
          JOIN public.app_roles r ON r.key = p.role
         WHERE p.id::text = auth.uid()::text
           AND p.staff_removed_at IS NULL
           AND COALESCE(p.status, 'active') = 'active'
           AND r.is_full_access
    );
$$;

-- ---------------------------------------------------------------------------
-- Profile guards
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_staff_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.app_roles r
         WHERE r.key = NEW.role AND (r.is_staff OR r.key = 'suspended')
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

CREATE OR REPLACE FUNCTION public.enforce_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.app_roles WHERE key = NEW.role) THEN
        RAISE EXCEPTION 'Unknown role %', NEW.role USING ERRCODE = '23514';
    END IF;
    IF NEW.access_level IS NULL OR NEW.access_level NOT BETWEEN 1 AND 3 THEN
        RAISE EXCEPTION 'Access level must be 1, 2 or 3' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_role_guard ON public.profiles;
CREATE TRIGGER profiles_role_guard
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_role();

CREATE OR REPLACE FUNCTION public.enforce_profile_rbac()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    -- Service-role requests have no auth.uid(); the server route has already
    -- checked the caller's permission. Browser requests are checked here too.
    IF auth.uid() IS NOT NULL THEN
        IF NEW.role IS DISTINCT FROM OLD.role OR NEW.access_level IS DISTINCT FROM OLD.access_level THEN
            IF NEW.id::text = auth.uid()::text THEN
                RAISE EXCEPTION 'You cannot change your own role or access level'
                    USING ERRCODE = '42501';
            END IF;
            IF NOT public.has_permission('staff.manage') THEN
                RAISE EXCEPTION 'Changing a staff role or access level requires staff.manage'
                    USING ERRCODE = '42501';
            END IF;
            IF (OLD.role IN ('admin', 'developer') OR NEW.role IN ('admin', 'developer'))
               AND NOT public.has_permission('system.admin') THEN
                RAISE EXCEPTION 'Only full-access staff can change an Admin Operations or Developer account'
                    USING ERRCODE = '42501';
            END IF;
            IF NOT public.has_permission('system.admin') THEN
                IF (SELECT sort_order FROM public.app_roles WHERE key = OLD.role) >
                   (SELECT sort_order FROM public.app_roles WHERE key = public.app_role())
                   OR (SELECT sort_order FROM public.app_roles WHERE key = NEW.role) >
                      (SELECT sort_order FROM public.app_roles WHERE key = public.app_role()) THEN
                    RAISE EXCEPTION 'You cannot change a role above your own level'
                        USING ERRCODE = '42501';
                END IF;
            END IF;
        END IF;

        IF NEW.staff_removed_at IS DISTINCT FROM OLD.staff_removed_at
           AND NOT public.has_permission('staff.manage') THEN
            RAISE EXCEPTION 'Archiving staff requires staff.manage' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_rbac_guard ON public.profiles;
CREATE TRIGGER profiles_rbac_guard
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_rbac();

-- ---------------------------------------------------------------------------
-- RLS policies upgraded from role-name checks to permission checks
-- ---------------------------------------------------------------------------

-- Catalog: public read, permission-based write.
DROP POLICY IF EXISTS catalog_write_products ON public.products;
CREATE POLICY catalog_write_products ON public.products
    FOR ALL TO authenticated
    USING (public.has_permission('products.manage'))
    WITH CHECK (public.has_permission('products.manage'));

DROP POLICY IF EXISTS catalog_write_services ON public.services;
CREATE POLICY catalog_write_services ON public.services
    FOR ALL TO authenticated
    USING (public.has_permission('site.manage'))
    WITH CHECK (public.has_permission('site.manage'));

DROP POLICY IF EXISTS catalog_write_cities ON public.city_marker_groups;
CREATE POLICY catalog_write_cities ON public.city_marker_groups
    FOR ALL TO authenticated
    USING (public.has_permission('site.manage'))
    WITH CHECK (public.has_permission('site.manage'));

DROP POLICY IF EXISTS catalog_write_shipping ON public.shipping_rates;
CREATE POLICY catalog_write_shipping ON public.shipping_rates
    FOR ALL TO authenticated
    USING (public.has_permission('site.manage'))
    WITH CHECK (public.has_permission('site.manage'));

DROP POLICY IF EXISTS catalog_write_availability ON public.availability_settings;
CREATE POLICY catalog_write_availability ON public.availability_settings
    FOR ALL TO authenticated
    USING (public.has_permission('site.manage') OR public.has_permission('appointments.manage'))
    WITH CHECK (public.has_permission('site.manage') OR public.has_permission('appointments.manage'));

DROP POLICY IF EXISTS catalog_write_overrides ON public.availability_overrides;
CREATE POLICY catalog_write_overrides ON public.availability_overrides
    FOR ALL TO authenticated
    USING (public.has_permission('site.manage') OR public.has_permission('appointments.manage'))
    WITH CHECK (public.has_permission('site.manage') OR public.has_permission('appointments.manage'));

-- Profiles
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
    FOR SELECT TO authenticated
    USING (
        id::text = auth.uid()::text
        OR public.has_permission('staff.view')
        OR public.has_permission('customers.view')
        OR public.has_permission('appointments.view')
        OR public.has_permission('job_console.view')
        OR public.has_permission('messages.view')
        OR public.has_permission('tech.access')
        OR public.has_permission('dashboard.view')
    );

DROP POLICY IF EXISTS profiles_insert_self ON public.profiles;
CREATE POLICY profiles_insert_self ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (id::text = auth.uid()::text AND role = 'customer' AND access_level = 1);

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
    FOR UPDATE TO authenticated
    USING (
        id::text = auth.uid()::text
        OR public.has_permission('staff.manage')
        OR public.has_permission('customers.manage')
    )
    WITH CHECK (
        public.has_permission('staff.manage')
        OR public.has_permission('customers.manage')
        OR (
            id::text = auth.uid()::text
            AND role IS NOT DISTINCT FROM public.app_role()
            AND access_level IS NOT DISTINCT FROM public.current_access_level()
        )
    );

DROP POLICY IF EXISTS profiles_delete_admin ON public.profiles;
CREATE POLICY profiles_delete_admin ON public.profiles
    FOR DELETE TO authenticated USING (public.has_permission('staff.manage'));

-- Customer-owned data
DROP POLICY IF EXISTS vehicles_own ON public.vehicles;
CREATE POLICY vehicles_own ON public.vehicles
    FOR ALL TO authenticated
    USING (
        user_id::text = auth.uid()::text
        OR public.has_permission('customers.view')
        OR public.has_permission('appointments.view')
        OR public.has_permission('job_console.view')
        OR public.has_permission('tech.access')
    )
    WITH CHECK (
        user_id::text = auth.uid()::text
        OR public.has_permission('customers.manage')
    );

DROP POLICY IF EXISTS addresses_own ON public.addresses;
CREATE POLICY addresses_own ON public.addresses
    FOR ALL TO authenticated
    USING (
        user_id::text = auth.uid()::text
        OR public.has_permission('customers.view')
        OR public.has_permission('appointments.view')
        OR public.has_permission('job_console.view')
        OR public.has_permission('tech.access')
    )
    WITH CHECK (
        user_id::text = auth.uid()::text
        OR public.has_permission('customers.manage')
    );

-- Bookings and their money
DROP POLICY IF EXISTS bookings_select ON public.bookings;
CREATE POLICY bookings_select ON public.bookings
    FOR SELECT TO authenticated
    USING (
        user_id::text = auth.uid()::text
        OR assigned_tech_id::text = auth.uid()::text
        OR public.has_permission('dashboard.view')
        OR public.has_permission('appointments.view')
        OR public.has_permission('job_console.view')
        OR public.has_permission('installations.view')
        OR public.has_permission('install_views.view')
        OR public.has_permission('customers.view')
        OR public.has_permission('live_orders.view')
        OR public.has_permission('tech.access')
    );

DROP POLICY IF EXISTS bookings_update_staff ON public.bookings;
CREATE POLICY bookings_update_staff ON public.bookings
    FOR UPDATE TO authenticated
    USING (
        (assigned_tech_id::text = auth.uid()::text AND public.has_permission('tech.jobs.update'))
        OR public.has_permission('appointments.manage')
        OR public.has_permission('jobs.manage')
    )
    WITH CHECK (
        (assigned_tech_id::text = auth.uid()::text AND public.has_permission('tech.jobs.update'))
        OR public.has_permission('appointments.manage')
        OR public.has_permission('jobs.manage')
    );

DROP POLICY IF EXISTS bookings_delete_admin ON public.bookings;
CREATE POLICY bookings_delete_admin ON public.bookings
    FOR DELETE TO authenticated
    USING (
        public.has_permission('system.admin')
        OR (public.has_permission('appointments.manage') AND public.current_access_level() >= 3)
    );

DROP POLICY IF EXISTS booking_items_select ON public.booking_items;
CREATE POLICY booking_items_select ON public.booking_items
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.bookings b
             WHERE b.id = booking_items.booking_id
               AND (b.user_id::text = auth.uid()::text
                    OR b.assigned_tech_id::text = auth.uid()::text)
        )
        OR public.has_permission('dashboard.view')
        OR public.has_permission('appointments.view')
        OR public.has_permission('job_console.view')
        OR public.has_permission('installations.view')
        OR public.has_permission('install_views.view')
        OR public.has_permission('tech.access')
    );

DROP POLICY IF EXISTS booking_items_staff_write ON public.booking_items;
CREATE POLICY booking_items_staff_write ON public.booking_items
    FOR ALL TO authenticated
    USING (
        public.has_permission('appointments.manage')
        OR public.has_permission('job_console.manage')
        OR public.has_permission('installations.manage')
    )
    WITH CHECK (
        public.has_permission('appointments.manage')
        OR public.has_permission('job_console.manage')
        OR public.has_permission('installations.manage')
    );

DROP POLICY IF EXISTS booking_payments_access ON public.booking_payments;
CREATE POLICY booking_payments_access ON public.booking_payments
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.bookings b
             WHERE b.id = booking_payments.booking_id
               AND (b.user_id::text = auth.uid()::text
                    OR b.assigned_tech_id::text = auth.uid()::text)
        )
        OR public.has_permission('dashboard.view')
        OR public.has_permission('appointments.view')
        OR public.has_permission('job_console.view')
        OR public.has_permission('tech.access')
    );

DROP POLICY IF EXISTS booking_payments_write_staff ON public.booking_payments;
CREATE POLICY booking_payments_write_staff ON public.booking_payments
    FOR INSERT TO authenticated
    WITH CHECK (
        public.has_permission('job_console.manage')
        OR public.has_permission('tech.payments.charge')
    );

DROP POLICY IF EXISTS payments_admin ON public.payments;
CREATE POLICY payments_admin ON public.payments
    FOR ALL TO authenticated
    USING (
        public.has_permission('job_console.manage')
        OR public.has_permission('system.admin')
    )
    WITH CHECK (
        public.has_permission('job_console.manage')
        OR public.has_permission('system.admin')
    );

DROP POLICY IF EXISTS payments_read_own ON public.payments;
CREATE POLICY payments_read_own ON public.payments
    FOR SELECT TO authenticated
    USING (
        public.has_permission('dashboard.view')
        OR public.has_permission('job_console.view')
        OR EXISTS (
            SELECT 1 FROM public.bookings b
             WHERE b.id = payments.booking_id AND b.user_id::text = auth.uid()::text
        )
    );

-- Messaging, settings, audit trail
DROP POLICY IF EXISTS communications_read ON public.communications;
CREATE POLICY communications_read ON public.communications
    FOR SELECT TO authenticated
    USING (
        user_id::text = auth.uid()::text
        OR public.has_permission('messages.view')
        OR public.has_permission('messages.send')
    );

DROP POLICY IF EXISTS communications_write_staff ON public.communications;
CREATE POLICY communications_write_staff ON public.communications
    FOR INSERT TO authenticated
    WITH CHECK (public.has_permission('messages.send'));

DROP POLICY IF EXISTS admin_settings_admin ON public.admin_settings;
CREATE POLICY admin_settings_admin ON public.admin_settings
    FOR ALL TO authenticated
    USING (public.has_permission('site.manage') OR public.has_permission('system.admin'))
    WITH CHECK (public.has_permission('site.manage') OR public.has_permission('system.admin'));

DROP POLICY IF EXISTS audits_insert_self ON public.audits;
CREATE POLICY audits_insert_self ON public.audits
    FOR INSERT TO authenticated
    WITH CHECK (performed_by::text = auth.uid()::text AND public.is_staff());

DROP POLICY IF EXISTS audits_read_staff ON public.audits;
CREATE POLICY audits_read_staff ON public.audits
    FOR SELECT TO authenticated USING (public.has_permission('audits.view'));

-- A quick read-only report for the applier log.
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
