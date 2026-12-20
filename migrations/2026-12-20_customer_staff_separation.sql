-- Customers and staff are separate accounts.
-- A customer profile can never change into a staff or suspended profile.
-- Staff accounts are created only through the Staff creation route.

CREATE OR REPLACE FUNCTION public.enforce_customer_staff_separation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF OLD.role = 'customer' AND NEW.role IS DISTINCT FROM 'customer' THEN
        RAISE EXCEPTION 'Customer accounts are always customers'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS profiles_customer_staff_separation ON public.profiles;
CREATE TRIGGER profiles_customer_staff_separation
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.enforce_customer_staff_separation();
