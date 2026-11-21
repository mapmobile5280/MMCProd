-- Promo codes and their redemptions. A code is either a percentage or a fixed
-- amount off the product subtotal; shipping, tax and the arrival fee are never
-- discounted. Personal codes (the birthday gift) carry a customer_id and an
-- email so only that account can use them.

CREATE TABLE IF NOT EXISTS public.promo_codes (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code              text NOT NULL UNIQUE,
    kind              text NOT NULL DEFAULT 'percent' CHECK (kind IN ('percent', 'fixed')),
    value             numeric(10, 2) NOT NULL CHECK (value > 0),
    min_subtotal      numeric(10, 2) NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
    starts_at         timestamptz NOT NULL DEFAULT now(),
    ends_at           timestamptz,
    max_redemptions   integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
    per_customer_limit integer NOT NULL DEFAULT 1 CHECK (per_customer_limit > 0),
    active            boolean NOT NULL DEFAULT true,
    customer_id       uuid REFERENCES auth.users (id) ON DELETE CASCADE,
    email             text,
    source            text NOT NULL DEFAULT 'campaign',
    birthday_year     integer,
    note              text,
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS promo_codes_code_idx ON public.promo_codes (code);

-- One birthday code per profile per year, enforced by the database rather than
-- by the job's own bookkeeping.
CREATE UNIQUE INDEX IF NOT EXISTS promo_codes_birthday_once_idx
    ON public.promo_codes (customer_id, birthday_year)
    WHERE source = 'birthday' AND customer_id IS NOT NULL AND birthday_year IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.promo_redemptions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    promo_id        uuid NOT NULL REFERENCES public.promo_codes (id) ON DELETE CASCADE,
    booking_id      uuid REFERENCES public.bookings (id) ON DELETE SET NULL,
    user_id         uuid,
    email           text,
    discount_amount numeric(10, 2) NOT NULL DEFAULT 0,
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- A booking can only spend one code, and a retried confirmation cannot record
-- the same redemption twice.
CREATE UNIQUE INDEX IF NOT EXISTS promo_redemptions_booking_idx
    ON public.promo_redemptions (booking_id)
    WHERE booking_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS promo_redemptions_promo_idx
    ON public.promo_redemptions (promo_id, created_at DESC);

-- Codes are read and written by the server only; no client policy is granted.
ALTER TABLE public.promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promo_redemptions ENABLE ROW LEVEL SECURITY;
