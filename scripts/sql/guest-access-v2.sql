-- Booking numbers are the first eight hex characters of a booking id, so two
-- orders can share a prefix. The lookup now returns every match (bounded) and
-- callers refuse the ambiguous case instead of picking one at random.

DROP FUNCTION IF EXISTS public.find_booking_by_number(text);

CREATE OR REPLACE FUNCTION public.find_bookings_by_number(p_number text)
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
     LIMIT 5;
$$;

REVOKE ALL ON FUNCTION public.find_bookings_by_number(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.find_bookings_by_number(text) TO service_role;
