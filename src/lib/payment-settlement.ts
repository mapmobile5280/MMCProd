import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { billablePaidAmount, round2, type LedgerRow } from '@/lib/payment-plans';

/**
 * Stripe intent types that settle the job balance through the normal checkout
 * ledger. Holds, restocking fees, technician add-on charges and in-store card
 * parts have their own handlers and must never be passed to these routes, or
 * the same charge would be recorded twice (or the wrong way).
 */
export const SETTLEABLE_INTENT_TYPES = new Set([
  'cart_purchase',
  'cart_with_install',
  'booking',
  'deposit',
  'arrival_fee',
  'split_payment',
]);

/** True when an intent type is safe to settle on the job ledger. Legacy intents without a type still pass. */
export function isSettleableIntentType(type: unknown): boolean {
  if (type === undefined || type === null || type === '') return true;
  return typeof type === 'string' && SETTLEABLE_INTENT_TYPES.has(type);
}

export type BookingPaymentType = 'full' | 'deposit' | 'split' | 'arrival_fee';

export type RecordBookingPaymentInput = {
  bookingId: string;
  paymentIntentId: string;
  /** Gross amount Stripe captured for this intent, in dollars. */
  amount: number;
  paymentType: BookingPaymentType;
  /**
   * Part of the capture that is a non-creditable arrival fee. Pay-on-arrival
   * intents collect the 30% down payment and this fee together, so the fee is
   * booked as its own ledger row and kept out of the balance.
   */
  arrivalFeeAmount?: number;
  paymentMethod?: string | null;
  performedBy?: string | null;
  performerMapId?: string | null;
};

export type RecordBookingPaymentResult =
  | { ok: false; error: string }
  | {
      ok: true;
      alreadyRecorded: boolean;
      /** Amount recorded toward the booking total (after any refund). */
      recordedAmount: number;
      /** Amount returned to the card because the balance was already covered. */
      refundedAmount: number;
      paidAmount: number;
      remainingAmount: number;
      isFullyPaid: boolean;
    };

/**
 * Record a captured Stripe payment against a booking and return the resulting
 * balance.
 *
 * The payment ledger is the only source of truth, so however many payments a
 * booking receives the result is the same everywhere:
 *  - each intent is recorded at most once (webhook retries and confirm races
 *    are no-ops),
 *  - arrival convenience fees never count toward the booking total,
 *  - anything that would push the total collected past the booking amount is
 *    refunded immediately instead of being kept.
 */
export async function recordBookingPayment(
  input: RecordBookingPaymentInput
): Promise<RecordBookingPaymentResult> {
  if (!stripe) return { ok: false, error: 'Stripe is not configured.' };
  const gatewayBlocked = stripeGatewayBlocked();
  if (gatewayBlocked) return { ok: false, error: gatewayBlocked };

  const grossAmount = round2(Number(input.amount) || 0);
  if (!(grossAmount > 0)) {
    return { ok: false, error: 'Payment amount must be greater than zero' };
  }

  const arrivalFeeAmount = round2(
    Math.max(0, Math.min(Number(input.arrivalFeeAmount) || 0, grossAmount))
  );
  const billableCapture = round2(grossAmount - arrivalFeeAmount);

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('total_amount')
    .eq('id', input.bookingId)
    .single();

  if (bookingError || !booking) {
    return { ok: false, error: 'Booking not found' };
  }

  const { data: existing, error: existingError } = await supabase
    .from('booking_payments')
    .select('id, status')
    .eq('payment_intent_id', input.paymentIntentId)
    .maybeSingle();

  if (existingError) {
    console.error('Failed to look up payment intent:', existingError);
    return { ok: false, error: 'Failed to record payment' };
  }

  const alreadyRecorded = existing?.status === 'succeeded';

  if (!alreadyRecorded) {
    const { data: ledger, error: ledgerError } = await supabase
      .from('booking_payments')
      .select('amount, payment_type')
      .eq('booking_id', input.bookingId)
      .eq('status', 'succeeded');

    if (ledgerError) {
      console.error('Failed to read payment ledger:', ledgerError);
      return { ok: false, error: 'Failed to read the payment ledger' };
    }

    const totalAmount = round2(Number(booking.total_amount) || 0);
    const settledBefore = billablePaidAmount(ledger as LedgerRow[]);
    let recordedAmount = billableCapture;
    let refundedAmount = 0;

    // An older intent can still be confirmed after other payments have already
    // settled the balance. Instead of keeping money the booking does not owe,
    // refund the excess and record only what the balance can absorb.
    if (input.paymentType !== 'arrival_fee') {
      const excess = round2(settledBefore + billableCapture - totalAmount);
      if (excess > 0) {
        const refundCents = Math.round(Math.min(excess, billableCapture) * 100);
        if (refundCents > 0) {
          try {
            const refund = await stripe.refunds.create(
              {
                payment_intent: input.paymentIntentId,
                amount: refundCents,
                // Tagged so the Stripe webhook never records this refund again:
                // the ledger row below already does.
                metadata: { source: "overpay", booking_id: input.bookingId },
              },
              { idempotencyKey: `refund-overpay-${input.paymentIntentId}` }
            );
            if (refund.status === "succeeded") {
              refundedAmount = refundCents / 100;
              recordedAmount = round2(billableCapture - refundedAmount);
            } else {
              // The money has not left yet, so keep the full amount on record
              // until Stripe says the refund is final.
              console.warn("Overpayment refund is not final yet:", refund.id, refund.status);
            }
          } catch (refundError) {
            console.error('Failed to refund an overpayment:', refundError);
            return {
              ok: false,
              error: 'This payment exceeds the remaining balance and could not be refunded. Please contact support.',
            };
          }
        }
      }
    }

    if (recordedAmount > 0) {
      const { error: paymentRecordError } = await supabase
        .from('booking_payments')
        .upsert(
          {
            booking_id: input.bookingId,
            payment_intent_id: input.paymentIntentId,
            amount: recordedAmount,
            payment_type: input.paymentType,
            status: 'succeeded',
            payment_method: input.paymentMethod || 'card',
            performed_by: input.performedBy || null,
            performer_map_id: input.performerMapId || null,
          },
          { onConflict: 'payment_intent_id' }
        );

      if (paymentRecordError) {
        console.error('Failed to record payment:', paymentRecordError);
        return { ok: false, error: 'Failed to record payment' };
      }
    }

    // The arrival fee is a separate, non-creditable charge. It shares the Stripe
    // intent but needs its own ledger row so it never counts toward the total.
    if (arrivalFeeAmount > 0) {
      const { error: feeRecordError } = await supabase
        .from('booking_payments')
        .upsert(
          {
            booking_id: input.bookingId,
            payment_intent_id: `${input.paymentIntentId}:arrival-fee`,
            amount: arrivalFeeAmount,
            payment_type: 'arrival_fee',
            status: 'succeeded',
            payment_method: input.paymentMethod || 'card',
            performed_by: input.performedBy || null,
            performer_map_id: input.performerMapId || null,
          },
          { onConflict: 'payment_intent_id' }
        );

      if (feeRecordError) {
        console.error('Failed to record arrival fee:', feeRecordError);
        return { ok: false, error: 'Failed to record payment' };
      }
    }

    input.amount = recordedAmount;
  }

  const { data: freshLedger, error: freshLedgerError } = await supabase
    .from('booking_payments')
    .select('amount, payment_type')
    .eq('booking_id', input.bookingId)
    .eq('status', 'succeeded');

  if (freshLedgerError) {
    console.error('Failed to read payment ledger:', freshLedgerError);
    return { ok: false, error: 'Failed to read the payment ledger' };
  }

  const totalAmount = round2(Number(booking.total_amount) || 0);
  const paidAmount = round2(
    Math.min(totalAmount, billablePaidAmount(freshLedger as LedgerRow[]))
  );
  const isFullyPaid = paidAmount + 0.001 >= totalAmount;

  return {
    ok: true,
    alreadyRecorded,
    recordedAmount: input.amount,
    refundedAmount: alreadyRecorded ? 0 : round2(billableCapture - input.amount),
    paidAmount,
    remainingAmount: Math.max(0, round2(totalAmount - paidAmount)),
    isFullyPaid,
  };
}
