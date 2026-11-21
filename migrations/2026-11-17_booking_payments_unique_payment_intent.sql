-- Record each Stripe payment intent at most once.
--
-- The Stripe webhook, /api/confirm-payment and /api/split-payment/confirm all
-- write booking_payments. Without a database-level guard, a webhook retry or a
-- confirm call racing the webhook could insert two rows for the same intent and
-- double the booking's paid_amount.
--
-- A plain UNIQUE constraint is enough: Postgres treats NULLs as distinct, so
-- payment rows without an intent id (cash, manual adjustments) are unaffected,
-- while ON CONFLICT (payment_intent_id) DO NOTHING can be inferred by PostgREST.
--
-- Safe to re-run.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'booking_payments_payment_intent_id_key'
      AND conrelid = 'public.booking_payments'::regclass
  ) THEN
    ALTER TABLE public.booking_payments
      ADD CONSTRAINT booking_payments_payment_intent_id_key UNIQUE (payment_intent_id);
  END IF;
END $$;
