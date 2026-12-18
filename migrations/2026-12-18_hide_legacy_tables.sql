-- Legacy tables exposed through broad public read policies. The app does not
-- query them; keep them closed to anon and authenticated clients. Server code
-- uses the service role, which bypasses RLS.

DO $$
BEGIN
  IF to_regclass('public.technicians') IS NOT NULL THEN
    ALTER TABLE public.technicians ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Public Read Technicians" ON public.technicians;
    REVOKE ALL ON TABLE public.technicians FROM anon, authenticated;
  END IF;

  IF to_regclass('public.installations') IS NOT NULL THEN
    ALTER TABLE public.installations ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Public Read Installations" ON public.installations;
    REVOKE ALL ON TABLE public.installations FROM anon, authenticated;
  END IF;
END $$;
