-- Guest access: booking number lookup plus one-time emailed codes.
--
-- A guest never gets an account to read their order. They quote the short
-- booking number printed on their receipt, we email an 8-digit code, and the
-- verified click-through is turned into the same signed tracking token the
-- confirmation email uses.

CREATE TABLE IF NOT EXISTS public.guest_access_codes (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id  uuid NOT NULL REFERENCES public.bookings (id) ON DELETE CASCADE,
    code_hash   text NOT NULL,
    attempts    integer NOT NULL DEFAULT 0,
    expires_at  timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS guest_access_codes_booking_idx
    ON public.guest_access_codes (booking_id, created_at DESC);

-- Look a booking up by the 8-character number customers see (the first eight
-- hex characters of the booking id, e.g. 3F2A9C1B). Callers pass a normalised
-- value and any other punctuation is stripped so "3f2a-9c1b" also works.
CREATE OR REPLACE FUNCTION public.find_booking_by_number(p_number text)
RETURNS TABLE (
    id uuid,
    user_id uuid,
    customer_email text,
    customer_legal_name text,
    status text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT b.id,
           b.user_id,
           b.customer_email,
           b.customer_legal_name,
           b.status::text
      FROM public.bookings b
     WHERE replace(lower(b.id::text), '-', '')
           LIKE lower(regexp_replace(coalesce(p_number, ''), '[^a-zA-Z0-9]', '', 'g')) || '%'
     ORDER BY b.created_at DESC
     LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_booking_by_number(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_booking_by_number(text) TO service_role;
