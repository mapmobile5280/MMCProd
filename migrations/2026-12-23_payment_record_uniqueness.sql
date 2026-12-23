-- Block duplicate orders for the same Stripe PaymentIntent.
--
-- Digital purchases, legacy cart purchases and unmatched "review" payments
-- create their own bookings keyed by the PaymentIntent id. The ledger already
-- has a UNIQUE constraint on booking_payments.payment_intent_id; this index
-- gives orders the same guard so two webhook deliveries cannot create two.
--
-- NULL is allowed many times (normal bookings created before payment have no
-- PaymentIntent id yet). Safe to re-run.

CREATE UNIQUE INDEX IF NOT EXISTS bookings_stripe_payment_id_key
  ON public.bookings (stripe_payment_id)
  WHERE stripe_payment_id IS NOT NULL;
