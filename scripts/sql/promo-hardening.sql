-- A code is reserved against a booking while that checkout is in flight, so two
-- simultaneous checkouts for the same customer cannot both pass the limit
-- checks and pay. A reservation that never becomes a payment expires with the
-- checkout (30 minutes) and stops counting, so an abandoned cart does not burn
-- the code permanently.

ALTER TABLE public.promo_redemptions
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'completed';

ALTER TABLE public.promo_redemptions
    ADD COLUMN IF NOT EXISTS expires_at timestamptz;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'promo_redemptions_status_check'
    ) THEN
        ALTER TABLE public.promo_redemptions
            ADD CONSTRAINT promo_redemptions_status_check
            CHECK (status IN ('pending', 'completed', 'void'));
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS promo_redemptions_active_idx
    ON public.promo_redemptions (promo_id, status, expires_at);

-- Codes are compared upper-case everywhere, so store them that way.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'promo_codes_upper_code_check'
    ) THEN
        ALTER TABLE public.promo_codes
            ADD CONSTRAINT promo_codes_upper_code_check
            CHECK (code = upper(code));
    END IF;
END
$$;
