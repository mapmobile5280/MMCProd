-- ============================================================================
-- MAPmobile application schema
--
-- The original Supabase project is gone and the repository never carried DDL:
-- only Better Auth's tables exist in code (src/lib/auth-schema.ts via Drizzle).
-- This file reconstructs the 18 tables the app talks to, from its own queries,
-- inserts and admin forms. It is an idempotent migration: tables are created when
-- missing, and columns an older schema lacks are added, so it is safe to run on
-- every deploy. scripts/apply-seed.mjs runs it before the catalog seed.
--
--   psql "$DATABASE_URL" -f schema_app.sql
--   node scripts/apply-seed.mjs          # this file, then the catalog, then rls_policies.sql
--
-- Types follow usage: money is numeric(10,2), ids are uuid, *_at is timestamptz,
-- day/time columns are date/time, free-form blobs are jsonb.
--
-- Row Level Security is deliberately NOT enabled: the browser talks to these
-- tables with the anon key, and a fresh project has no policies yet. Enable RLS
-- and write policies per table before this holds anything you care about. The
-- one exception is api_rate_limits at the end of this file, which is server-only
-- and stays closed to anon and authenticated.
-- ============================================================================

-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is needed.

-- Older tables carry foreign keys into Better Auth's "user" table, which this
-- app never populates (login and register both use Supabase Auth, so identities
-- live in auth.users). Those constraints reject every real write, so drop any
-- foreign key that points at public."user".
DO $$
DECLARE
    con record;
BEGIN
    IF to_regclass('public."user"') IS NULL THEN
        RETURN;
    END IF;
    FOR con IN
        SELECT c.conrelid::regclass AS tbl, c.conname
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.confrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE c.contype = 'f' AND n.nspname = 'public' AND t.relname = 'user'
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', con.tbl, con.conname);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Customers and staff (profiles.id mirrors the auth user id)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id              uuid PRIMARY KEY,
    email           text,
    first_name      text,
    last_name       text,
    full_name       text,
    customer_number text,
    map_id          text,
    role            text NOT NULL DEFAULT 'customer',
    access_level    smallint NOT NULL DEFAULT 1 CHECK (access_level BETWEEN 1 AND 3),
    status          text DEFAULT 'active',
    tech_status     text,
    access_code     text,
    staff_removed_at timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name           text NOT NULL,
    description    text,
    price          numeric(10,2) NOT NULL DEFAULT 0,
    category       text,
    sub_category   text,
    brand          text,
    image_url      text,
    weight_lbs     numeric(6,2),
    is_digital     boolean NOT NULL DEFAULT false,
    active         boolean NOT NULL DEFAULT true,
    stock_quantity integer NOT NULL DEFAULT 0,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.services (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name           text NOT NULL,
    description    text,
    base_price     numeric(10,2) NOT NULL DEFAULT 0,
    category       text,
    image_url      text,
    estimated_time integer,
    active         boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vehicles (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid,
    year       integer,
    make       text,
    model      text,
    type       text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.addresses (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid,
    street     text,
    city       text,
    state      text,
    zip_code   text,
    label      text DEFAULT 'Home',
    created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Bookings, line items, payments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bookings (
    id                            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                       uuid,
    vehicle_id                    uuid,
    address_id                    uuid,
    service_id                    uuid,
    status                        text NOT NULL DEFAULT 'pending',
    payment_status                text NOT NULL DEFAULT 'unpaid',
    payment_method                text,
    service_address               text,
    latitude                      double precision,
    longitude                     double precision,
    vehicle_year                  integer,
    vehicle_make                  text,
    vehicle_model                 text,
    install_type                  text,
    booking_date                  timestamptz,
    start_time                    text,
    scheduled_time                text,
    completion_time               timestamptz,
    elapsed_time                  integer,
    technician_notes              text,
    customer_legal_name           text,
    customer_preferred_name       text,
    customer_email                text,
    customer_number               text,
    address_type                  text,
    business_install_authorized   boolean NOT NULL DEFAULT false,
    tech_contact_phone            text,
    total_amount                  numeric(10,2) NOT NULL DEFAULT 0,
    paid_amount                   numeric(10,2) NOT NULL DEFAULT 0,
    tax_amount                    numeric(10,2) NOT NULL DEFAULT 0,
    fee_amount                    numeric(10,2) NOT NULL DEFAULT 0,
    arrival_fee_paid              boolean NOT NULL DEFAULT false,
    co_retail_delivery_fee_applied boolean NOT NULL DEFAULT false,
    stripe_payment_id             text,
    expires_at                    timestamptz,
    lockout_until                 timestamptz,
    last_attempted_tech_id        uuid,
    assigned_tech_id              uuid,
    opt_in_at                     timestamptz,
    metadata                      jsonb,
    created_at                    timestamptz NOT NULL DEFAULT now(),
    updated_at                    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.booking_items (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id uuid REFERENCES public.bookings (id) ON DELETE CASCADE,
    service_id uuid,
    product_id uuid,
    quantity   integer NOT NULL DEFAULT 1,
    price      numeric(10,2) NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.booking_payments (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id        uuid REFERENCES public.bookings (id) ON DELETE CASCADE,
    amount            numeric(10,2) NOT NULL DEFAULT 0,
    payment_intent_id text,
    payment_method    text,
    payment_type      text,
    performed_by      uuid,
    performer_map_id  text,
    status            text,
    notes             text,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.payments (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id        uuid,
    amount            numeric(10,2) NOT NULL DEFAULT 0,
    currency          text DEFAULT 'usd',
    status            text,
    stripe_payment_id text,
    created_at        timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Map, scheduling, messaging, settings, audit
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.city_marker_groups (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name      text NOT NULL,
    longitude double precision,
    latitude  double precision,
    radius    double precision
);

CREATE TABLE IF NOT EXISTS public.shipping_rates (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text,
    amount     numeric(10,2) NOT NULL DEFAULT 0,
    active     boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.availability_settings (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    day_of_week           integer NOT NULL,
    start_time            time,
    end_time              time,
    slot_duration_minutes integer NOT NULL DEFAULT 60,
    is_active             boolean NOT NULL DEFAULT true,
    created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.availability_overrides (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    override_date date NOT NULL,
    is_blocked    boolean NOT NULL DEFAULT false,
    start_time    time,
    end_time      time,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.communications (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid,
    subject    text,
    content    text,
    sender_id  uuid,
    status     text DEFAULT 'sent',
    sent_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_settings (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    key        text NOT NULL UNIQUE,
    value      text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audits (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    performed_by      uuid,
    performer_map_id  text,
    action            text,
    entity_type       text,
    entity_id         uuid,
    metadata          jsonb,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cart_items (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL,
    product_id uuid NOT NULL,
    quantity   integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, product_id)
);

-- ---------------------------------------------------------------------------
-- Additive columns: databases created before this file (an older schema, or a
-- partially-migrated project) keep their tables, and only the missing columns
-- are added. Types of existing columns are never changed.
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email           text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS first_name      text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS last_name       text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name       text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS customer_number text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS map_id          text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role            text NOT NULL DEFAULT 'customer';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS access_level    smallint NOT NULL DEFAULT 1;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS status          text DEFAULT 'active';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS tech_status     text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS access_code     text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS staff_removed_at timestamptz;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at      timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at      timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS name           text NOT NULL;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description    text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS price          numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category       text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sub_category   text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS brand          text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_url      text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS weight_lbs     numeric(6,2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_digital     boolean NOT NULL DEFAULT false;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS active         boolean NOT NULL DEFAULT true;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock_quantity integer NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS created_at     timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_at     timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS name           text NOT NULL;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS description    text;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS base_price     numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS category       text;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS image_url      text;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS estimated_time integer;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS active         boolean NOT NULL DEFAULT true;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS created_at     timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS updated_at     timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS user_id    uuid;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS year       integer;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS make       text;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS model      text;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS type       text;
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS user_id    uuid;
ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS street     text;
ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS city       text;
ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS state      text;
ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS zip_code   text;
ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS label      text DEFAULT 'Home';
ALTER TABLE public.addresses ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS user_id                       uuid;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS vehicle_id                    uuid;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS address_id                    uuid;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS service_id                    uuid;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS status                        text NOT NULL DEFAULT 'pending';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS payment_status                text NOT NULL DEFAULT 'unpaid';
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS payment_method                text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS service_address               text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS latitude                      double precision;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS longitude                     double precision;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS vehicle_year                  integer;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS vehicle_make                  text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS vehicle_model                 text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS install_type                  text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS booking_date                  timestamptz;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS start_time                    text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS scheduled_time                text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS completion_time               timestamptz;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS elapsed_time                  integer;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS technician_notes              text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS customer_legal_name           text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS customer_preferred_name       text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS customer_email                text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS customer_number               text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS address_type                  text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS business_install_authorized   boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS tech_contact_phone            text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS total_amount                  numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS paid_amount                   numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS tax_amount                    numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS fee_amount                    numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS arrival_fee_paid              boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS co_retail_delivery_fee_applied boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS stripe_payment_id             text;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS expires_at                    timestamptz;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS lockout_until                 timestamptz;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS last_attempted_tech_id        uuid;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS assigned_tech_id              uuid;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS opt_in_at                     timestamptz;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS metadata                      jsonb;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS created_at                    timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS updated_at                    timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.booking_items ADD COLUMN IF NOT EXISTS booking_id uuid;
ALTER TABLE public.booking_items ADD COLUMN IF NOT EXISTS service_id uuid;
ALTER TABLE public.booking_items ADD COLUMN IF NOT EXISTS product_id uuid;
ALTER TABLE public.booking_items ADD COLUMN IF NOT EXISTS quantity   integer NOT NULL DEFAULT 1;
ALTER TABLE public.booking_items ADD COLUMN IF NOT EXISTS price      numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.booking_items ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS booking_id        uuid;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS amount            numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS payment_intent_id text;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS payment_method    text;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS payment_type      text;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS performed_by      uuid;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS performer_map_id  text;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS status            text;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS notes             text;
ALTER TABLE public.booking_payments ADD COLUMN IF NOT EXISTS created_at        timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS booking_id        uuid;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS amount            numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS currency          text DEFAULT 'usd';
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS status            text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS stripe_payment_id text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS created_at        timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.city_marker_groups ADD COLUMN IF NOT EXISTS name      text NOT NULL;
ALTER TABLE public.city_marker_groups ADD COLUMN IF NOT EXISTS longitude double precision;
ALTER TABLE public.city_marker_groups ADD COLUMN IF NOT EXISTS latitude  double precision;
ALTER TABLE public.city_marker_groups ADD COLUMN IF NOT EXISTS radius    double precision;
ALTER TABLE public.shipping_rates ADD COLUMN IF NOT EXISTS name       text;
ALTER TABLE public.shipping_rates ADD COLUMN IF NOT EXISTS amount     numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.shipping_rates ADD COLUMN IF NOT EXISTS active     boolean NOT NULL DEFAULT true;
ALTER TABLE public.shipping_rates ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.shipping_rates ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.availability_settings ADD COLUMN IF NOT EXISTS day_of_week           integer NOT NULL;
ALTER TABLE public.availability_settings ADD COLUMN IF NOT EXISTS start_time            time;
ALTER TABLE public.availability_settings ADD COLUMN IF NOT EXISTS end_time              time;
ALTER TABLE public.availability_settings ADD COLUMN IF NOT EXISTS slot_duration_minutes integer NOT NULL DEFAULT 60;
ALTER TABLE public.availability_settings ADD COLUMN IF NOT EXISTS is_active             boolean NOT NULL DEFAULT true;
ALTER TABLE public.availability_settings ADD COLUMN IF NOT EXISTS created_at            timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.availability_overrides ADD COLUMN IF NOT EXISTS override_date date NOT NULL;
ALTER TABLE public.availability_overrides ADD COLUMN IF NOT EXISTS is_blocked    boolean NOT NULL DEFAULT false;
ALTER TABLE public.availability_overrides ADD COLUMN IF NOT EXISTS start_time    time;
ALTER TABLE public.availability_overrides ADD COLUMN IF NOT EXISTS end_time      time;
ALTER TABLE public.availability_overrides ADD COLUMN IF NOT EXISTS created_at    timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.communications ADD COLUMN IF NOT EXISTS user_id    uuid;
ALTER TABLE public.communications ADD COLUMN IF NOT EXISTS subject    text;
ALTER TABLE public.communications ADD COLUMN IF NOT EXISTS content    text;
ALTER TABLE public.communications ADD COLUMN IF NOT EXISTS sender_id  uuid;
ALTER TABLE public.communications ADD COLUMN IF NOT EXISTS status     text DEFAULT 'sent';
ALTER TABLE public.communications ADD COLUMN IF NOT EXISTS sent_at    timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.admin_settings ADD COLUMN IF NOT EXISTS key        text NOT NULL UNIQUE;
ALTER TABLE public.admin_settings ADD COLUMN IF NOT EXISTS value      text;
ALTER TABLE public.admin_settings ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.admin_settings ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS performed_by      uuid;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS performer_map_id  text;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS action            text;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS entity_type       text;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS entity_id         uuid;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS metadata          jsonb;
ALTER TABLE public.audits ADD COLUMN IF NOT EXISTS created_at        timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.cart_items ADD COLUMN IF NOT EXISTS user_id    uuid NOT NULL;
ALTER TABLE public.cart_items ADD COLUMN IF NOT EXISTS product_id uuid NOT NULL;
ALTER TABLE public.cart_items ADD COLUMN IF NOT EXISTS quantity   integer NOT NULL DEFAULT 1;
ALTER TABLE public.cart_items ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
-- cart_items is upserted with onConflict 'user_id,product_id', which needs a
-- unique constraint on that pair.

-- ---------------------------------------------------------------------------
-- Rate limiting
--
-- The public API routes (assistant, split-payment) count requests here so the
-- window is shared by every worker and survives isolate recycling.
-- src/lib/rate-limit.ts calls bump_rate_limit() via RPC.
--
-- Keep in sync with scripts/sql/rate-limit.sql, which applies just this section.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  bucket text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL DEFAULT 0
);

-- Only the service role touches this table. RLS with no policies blocks anon
-- and authenticated access; the service key bypasses it.
ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.bump_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS TABLE (allowed boolean, remaining integer, retry_after integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_hits integer;
  v_start timestamptz;
BEGIN
  INSERT INTO public.api_rate_limits AS r (bucket, window_start, hits)
  VALUES (p_bucket, v_now, 1)
  ON CONFLICT (bucket) DO UPDATE
    SET hits = CASE
          WHEN r.window_start <= v_now - make_interval(secs => p_window_seconds) THEN 1
          ELSE r.hits + 1
        END,
        window_start = CASE
          WHEN r.window_start <= v_now - make_interval(secs => p_window_seconds) THEN v_now
          ELSE r.window_start
        END
  RETURNING r.hits, r.window_start INTO v_hits, v_start;

  -- Occasionally clear out buckets nobody has touched for a day.
  IF random() < 0.02 THEN
    DELETE FROM public.api_rate_limits WHERE window_start < v_now - interval '1 day';
  END IF;

  RETURN QUERY
    SELECT
      v_hits <= p_limit,
      greatest(p_limit - v_hits, 0),
      CASE
        WHEN v_hits <= p_limit THEN 0
        ELSE greatest(
          1,
          ceil(extract(epoch FROM (v_start + make_interval(secs => p_window_seconds) - v_now)))::integer
        )
      END;
END;
$fn$;

REVOKE ALL ON FUNCTION public.bump_rate_limit(text, integer, integer) FROM public;
REVOKE ALL ON TABLE public.api_rate_limits FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bump_rate_limit(text, integer, integer) TO service_role;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;

CREATE INDEX IF NOT EXISTS api_rate_limits_window_idx ON public.api_rate_limits (window_start);
CREATE INDEX IF NOT EXISTS app_errors_created_idx ON public.app_errors (created_at DESC);

-- ---------------------------------------------------------------------------
-- Application errors
--
-- Browser and server failures recorded by src/lib/app-errors.ts. Server-only:
-- no anon or authenticated access, so a crash report cannot leak internals.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message text NOT NULL,
  stack text,
  url text,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_errors FROM anon, authenticated;
GRANT ALL ON TABLE public.app_errors TO service_role;

-- ---------------------------------------------------------------------------
-- Contact messages and newsletter signups
--
-- Written only by the server (service role) from the contact and newsletter
-- routes. Never readable or writable with anon/authenticated keys.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.contact_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  vehicle text,
  message text NOT NULL,
  source text NOT NULL DEFAULT 'contact_page',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.newsletter_subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  source text NOT NULL DEFAULT 'home_newsletter',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.contact_messages FROM anon, authenticated;
REVOKE ALL ON TABLE public.newsletter_subscribers FROM anon, authenticated;
GRANT ALL ON TABLE public.contact_messages TO service_role;
GRANT ALL ON TABLE public.newsletter_subscribers TO service_role;
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_subscribers_email_key ON public.newsletter_subscribers (email);
CREATE INDEX IF NOT EXISTS contact_messages_created_idx ON public.contact_messages (created_at DESC);

-- ---------------------------------------------------------------------------
-- Stock decrement for a paid order
--
-- Locks the booking, subtracts each physical product line once, and marks the
-- booking metadata so webhook retries and racing events are no-ops. Digital
-- products and service lines are skipped.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decrement_booking_stock(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_meta jsonb;
  v_item record;
  v_items integer := 0;
BEGIN
  SELECT metadata INTO v_meta
    FROM public.bookings
   WHERE id = p_booking_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'booking_not_found');
  END IF;

  IF COALESCE(v_meta->>'stock_decremented_at', '') <> '' THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'items', 0);
  END IF;

  FOR v_item IN
    SELECT bi.product_id, GREATEST(1, COALESCE(bi.quantity, 1)) AS quantity
      FROM public.booking_items bi
      JOIN public.products p ON p.id = bi.product_id
     WHERE bi.booking_id = p_booking_id
       AND bi.product_id IS NOT NULL
       AND COALESCE(p.is_digital, false) = false
  LOOP
    UPDATE public.products
       SET stock_quantity = GREATEST(0, COALESCE(stock_quantity, 0) - v_item.quantity),
           updated_at = now()
     WHERE id = v_item.product_id;
    v_items := v_items + 1;
  END LOOP;

  UPDATE public.bookings
     SET metadata = COALESCE(metadata, '{}'::jsonb)
                    || jsonb_build_object('stock_decremented_at', now()::text)
   WHERE id = p_booking_id;

  RETURN jsonb_build_object('ok', true, 'already', false, 'items', v_items);
END;
$fn$;

REVOKE ALL ON FUNCTION public.decrement_booking_stock(uuid) FROM public;
REVOKE ALL ON FUNCTION public.decrement_booking_stock(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decrement_booking_stock(uuid) TO service_role;

-- Indexes last: they reference columns the ALTER block above may have just added.
CREATE INDEX IF NOT EXISTS profiles_role_idx ON public.profiles (role);
CREATE INDEX IF NOT EXISTS profiles_customer_number_idx ON public.profiles (customer_number);
CREATE INDEX IF NOT EXISTS products_active_idx ON public.products (active);
CREATE INDEX IF NOT EXISTS products_sub_category_idx ON public.products (sub_category);
CREATE INDEX IF NOT EXISTS services_active_idx ON public.services (active);
CREATE INDEX IF NOT EXISTS vehicles_user_idx ON public.vehicles (user_id);
CREATE INDEX IF NOT EXISTS addresses_user_idx ON public.addresses (user_id);
CREATE INDEX IF NOT EXISTS bookings_user_idx ON public.bookings (user_id);
CREATE INDEX IF NOT EXISTS bookings_status_idx ON public.bookings (status);
CREATE INDEX IF NOT EXISTS bookings_date_idx ON public.bookings (booking_date);
CREATE INDEX IF NOT EXISTS bookings_updated_idx ON public.bookings (updated_at DESC);
CREATE INDEX IF NOT EXISTS bookings_tech_idx ON public.bookings (assigned_tech_id);
CREATE INDEX IF NOT EXISTS booking_items_booking_idx ON public.booking_items (booking_id);
CREATE INDEX IF NOT EXISTS booking_payments_booking_idx ON public.booking_payments (booking_id);
CREATE INDEX IF NOT EXISTS payments_status_idx ON public.payments (status);
CREATE INDEX IF NOT EXISTS communications_user_idx ON public.communications (user_id);
CREATE INDEX IF NOT EXISTS audits_created_idx ON public.audits (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS cart_items_user_product_key ON public.cart_items (user_id, product_id);
