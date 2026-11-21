-- ============================================================================
-- Operational defaults that the storefront and the booking calendar expect.
--
-- Catalog data (products, services, city_marker_groups) comes from
-- seed_sfd_catalog.sql; this file only fills scheduling and delivery settings
-- that a brand-new project has no rows for. Idempotent: run it as often as you like.
--
--   psql "$DATABASE_URL" -f seed_operations.sql
-- ============================================================================

BEGIN;

-- Monday-Sunday, 8:00-18:00, hourly slots.
INSERT INTO public.availability_settings (day_of_week, start_time, end_time, slot_duration_minutes, is_active)
SELECT d, '08:00'::time, '18:00'::time, 60, true
  FROM generate_series(0, 6) AS d
 WHERE NOT EXISTS (SELECT 1 FROM public.availability_settings s WHERE s.day_of_week = d);

-- One active delivery rate: the shop's own van, so no shipping charge.
INSERT INTO public.shipping_rates (name, amount, active)
SELECT 'Denver Metro Delivery', 0, true
 WHERE NOT EXISTS (SELECT 1 FROM public.shipping_rates WHERE active);

COMMIT;

-- Note: admin_settings.admin_override_code is intentionally NOT seeded. The
-- staff-override route (api/admin/staff/admin-override) returns 403 until an
-- admin sets a code, which is safer than shipping a default one in the repo.
