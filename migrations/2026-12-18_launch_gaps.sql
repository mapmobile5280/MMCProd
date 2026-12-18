-- Launch gaps: store contact and newsletter messages, lower stock on paid
-- orders, and remove internal supplier notes from product descriptions.
--
-- Idempotent and additive. Safe to apply on the live database before the code
-- deploy: the new tables and function are unused until the new routes and
-- webhook call them.

-- ---------------------------------------------------------------------------
-- Contact messages and newsletter signups (server-only)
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
-- Stock decrement for a paid order (once per booking)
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

-- ---------------------------------------------------------------------------
-- Product copy: remove internal supplier notes.
--
-- 1,258 catalog rows end with stock location, dealer tier and shipping weight
-- notes after the SKU sentence. Keep the customer-facing title/SKU line only.
-- ---------------------------------------------------------------------------
UPDATE public.products
   SET description = regexp_replace(description, '(\(SKU [^)]+\)\.).*$', '\1'),
       updated_at = now()
 WHERE description ~ '(Dealer tier|Denver Branch|Ships at)'
   AND description ~ '\(SKU [^)]+\)\.';
