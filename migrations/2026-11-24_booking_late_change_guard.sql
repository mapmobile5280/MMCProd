-- Late-change guard for bookings.
--
-- The $20 fee used to depend on the path that moved an appointment: the reschedule
-- route and the job console stamp late_reschedule_at, but a customer could PATCH
-- public.bookings straight through PostgREST (RLS lets an owner update their own
-- pending/confirmed job) and change booking_date / scheduled_time without ever
-- touching a route. The job then moved with no mark, so nothing could collect it.
--
-- This trigger makes the appointment itself the source of truth:
--   * any UPDATE that changes booking_date or scheduled_time is stamped when the
--     appointment being moved was inside its 24-hour window, whoever writes it
--     (browser, PostgREST, server, operator console);
--   * once fee evidence exists it can never be erased or rewritten by a later
--     write, so a follow-up request cannot clear the stamp before collection.
--
-- The fee itself is still captured by the server (a hold that belongs to this
-- booking, or the card on file); collectOwedLateChangeFees() picks up anything
-- the database stamped without a route charging it.
--
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- Appointment start from the stored date and time window ("10:00 AM - 12:00 PM",
-- "10:00", "2:00 PM"). NULL for a product-only job or an unreadable value, which
-- is exactly when no late-change fee applies.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booking_appointment_start(p_date text, p_time text)
RETURNS timestamptz
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    d   date;
    m   text[];
    h   int;
    mi  int;
    mer text;
BEGIN
    IF p_date IS NULL OR btrim(p_date) = '' THEN RETURN NULL; END IF;
    IF p_time IS NULL OR btrim(p_time) = '' OR lower(btrim(p_time)) = 'no installation' THEN
        RETURN NULL;
    END IF;

    d := substr(btrim(p_date), 1, 10)::date;

    m := regexp_match(btrim(p_time), '^([0-9]{1,2})(?::([0-9]{2}))?\s*([ap]m)?', 'i');
    IF m IS NULL THEN RETURN NULL; END IF;

    h   := m[1]::int;
    mi  := COALESCE(m[2], '0')::int;
    mer := lower(COALESCE(m[3], ''));

    IF mer = 'pm' AND h < 12 THEN h := h + 12; END IF;
    IF mer = 'am' AND h = 12 THEN h := 0; END IF;
    IF h > 23 OR mi > 59 THEN RETURN NULL; END IF;

    RETURN (d::text || ' ' || lpad(h::text, 2, '0') || ':' || lpad(mi::text, 2, '0') || ':00')::timestamptz;
EXCEPTION WHEN others THEN
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- The guard itself
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bookings_guard_late_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    -- Everything that proves the fee is owed, or that it has been collected.
    protected text[] := ARRAY[
        'late_reschedule_at',
        'late_reschedule_from_date',
        'late_reschedule_from_time',
        'restocking_fee_reason',
        'restocking_fee_payment_intent_id',
        'restocking_fee_charged_at',
        'restocking_fee_amount',
        'restocking_fee_policy_version'
    ];
    key      text;
    old_meta jsonb := COALESCE(OLD.metadata, '{}'::jsonb);
    new_meta jsonb := COALESCE(NEW.metadata, '{}'::jsonb);
    old_start timestamptz;
BEGIN
    -- 1. Fee evidence, once written, survives every later UPDATE. The server
    --    only ever adds keys (and rewrites a value to the same value), so a
    --    client that sends a smaller metadata object cannot drop the stamp.
    FOREACH key IN ARRAY protected LOOP
        IF old_meta ? key THEN
            IF NOT (new_meta ? key)
               OR (new_meta -> key) IS DISTINCT FROM (old_meta -> key) THEN
                new_meta := jsonb_set(new_meta, ARRAY[key], old_meta -> key, true);
            END IF;
        END IF;
    END LOOP;

    -- 2. Every change of the appointment is judged on the appointment being
    --    left behind: inside 24 hours it is a late change, whatever client made
    --    it, so the $20 is owed and recorded here rather than only in a route.
    IF (NEW.booking_date IS DISTINCT FROM OLD.booking_date
        OR NEW.scheduled_time IS DISTINCT FROM OLD.scheduled_time)
       AND NOT (new_meta ? 'late_reschedule_at') THEN
        old_start := public.booking_appointment_start(OLD.booking_date::text, OLD.scheduled_time);

        IF old_start IS NOT NULL AND now() > old_start - interval '24 hours' THEN
            new_meta := new_meta || jsonb_build_object(
                'late_reschedule_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                'late_reschedule_from_date', OLD.booking_date::text,
                'late_reschedule_from_time', OLD.scheduled_time,
                'restocking_fee_reason', 'late_reschedule'
            );
        END IF;
    END IF;

    -- Leave a NULL metadata column alone when there is nothing to record.
    IF new_meta <> COALESCE(NEW.metadata, '{}'::jsonb) THEN
        NEW.metadata := new_meta;
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS bookings_guard_late_change ON public.bookings;
CREATE TRIGGER bookings_guard_late_change
    BEFORE UPDATE ON public.bookings
    FOR EACH ROW
    EXECUTE FUNCTION public.bookings_guard_late_change();

-- ---------------------------------------------------------------------------
-- Report what the guard sees (read-only; shows up in the applier log)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    stamped int;
BEGIN
    SELECT count(*) INTO stamped
      FROM public.bookings
     WHERE metadata ->> 'late_reschedule_at' IS NOT NULL;

    RAISE NOTICE 'late-change guard installed; % booking(s) already carry a late reschedule stamp', stamped;
END $$;
