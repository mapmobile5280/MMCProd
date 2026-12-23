import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { billablePaidAmount, round2, type LedgerRow } from '@/lib/payment-plans';
import { consumeStoreCredit, isStoredValueSource } from '@/lib/store-credit';

/**
 * Stripe intent types that settle the job balance through the normal checkout
 * ledger. Holds, restocking fees, technician add-on charges and in-store card
 * parts use the dedicated settlement helpers below so the webhook and the
 * payment routes agree on the same idempotent write.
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asUuid(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value : null;
}

type InsertLedgerResult =
  | { ok: true; alreadyRecorded: boolean }
  | { ok: false; error: string };

/**
 * Insert one ledger row keyed by payment_intent_id. The database unique
 * constraint on that column is the duplicate guard: a webhook retry or a
 * confirm route racing the webhook gets a duplicate-key error and treats the
 * payment as already recorded instead of writing it twice.
 */
export async function insertLedgerOnce(row: Record<string, unknown>): Promise<InsertLedgerResult> {
  const { error } = await supabase.from('booking_payments').insert(row);
  if (!error) return { ok: true, alreadyRecorded: false };
  if (error.code === '23505' || /duplicate key/i.test(error.message || '')) {
    return { ok: true, alreadyRecorded: true };
  }
  console.error('Failed to record payment ledger row:', error);
  return { ok: false, error: error.message || 'Failed to record payment' };
}

/** Recalculate paid_amount and payment_status from the ledger rows. */
export async function recomputeLedgerBalance(bookingId: string) {
  const { data: booking } = await supabase
    .from('bookings')
    .select('total_amount')
    .eq('id', bookingId)
    .maybeSingle();

  const { data: rows, error } = await supabase
    .from('booking_payments')
    .select('amount, payment_type')
    .eq('booking_id', bookingId)
    .eq('status', 'succeeded');

  if (error) {
    console.error('Failed to read payment ledger:', error);
    return { paid: 0, total: round2(Number(booking?.total_amount || 0)), paymentStatus: 'unpaid' };
  }

  const total = round2(Number(booking?.total_amount || 0));
  const paid = Math.max(0, billablePaidAmount((rows || []) as LedgerRow[]));
  const paymentStatus = paid <= 0 ? 'unpaid' : paid + 0.001 >= total ? 'paid' : 'partial';

  await supabase
    .from('bookings')
    .update({ paid_amount: paid, payment_status: paymentStatus })
    .eq('id', bookingId);

  return { paid, total, paymentStatus };
}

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
  /** Stored value attached to the intent metadata, consumed once on capture. */
  storeCredits?: Array<{ id: string; code?: string; amount: number }>;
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
 *  - store credit applied at checkout is recorded as its own tender row,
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
    .select('total_amount, metadata')
    .eq('id', input.bookingId)
    .single();

  if (bookingError || !booking) {
    return { ok: false, error: 'Booking not found' };
  }

  // Store credit used at checkout is money inside our system, not a card
  // charge. It still belongs in the same ledger, with its own tender row, so
  // the order shows the full amount paid while the card charge shows only the
  // remainder. Keyed by the credit id, so retries cannot apply it twice.
  const metadata = (booking.metadata || {}) as Record<string, unknown>;
  const credits: Array<{ id: string; code: string; amount: number; legacy: boolean }> = [];
  const addCredit = (id: string, code: string, amount: number, legacy: boolean) => {
    if (id && amount > 0 && !credits.some((c) => c.id === id)) {
      credits.push({ id, code, amount, legacy });
    }
  };
  if (Array.isArray(metadata.store_credits)) {
    for (const entry of metadata.store_credits as Array<Record<string, unknown>>) {
      const id = typeof entry?.id === 'string' ? entry.id : '';
      addCredit(id, typeof entry?.code === 'string' ? entry.code : '', round2(Number(entry?.amount || 0)), false);
    }
  }
  for (const entry of input.storeCredits || []) {
    addCredit(String(entry.id || ''), String(entry.code || ''), round2(Number(entry.amount || 0)), false);
  }
  const storeCreditAmount = round2(Number(metadata.store_credit_amount || 0));
  const creditId =
    typeof metadata.store_credit_id === 'string' && metadata.store_credit_id
      ? metadata.store_credit_id
      : typeof metadata.promo_id === 'string' && isStoredValueSource(metadata.promo_source)
        ? metadata.promo_id
        : '';
  if (storeCreditAmount > 0 && creditId && !credits.some((c) => c.id === creditId)) {
    credits.push({
      id: creditId,
      code: String(metadata.store_credit_code || metadata.promo_code || ''),
      amount: storeCreditAmount,
      legacy: true,
    });
  }
  for (const credit of credits) {
    // A balance credit can be used again on a later payment, so a balance use
    // is keyed by the payment intent. Old one-use credits keep the old key.
    const reference = credit.legacy
      ? `store-credit-apply-${credit.id}`
      : `store-credit-apply-${input.paymentIntentId}-${credit.id}`;
    const creditResult = await insertLedgerOnce({
      booking_id: input.bookingId,
      payment_intent_id: reference,
      amount: credit.amount,
      payment_type: 'store_credit',
      status: 'succeeded',
      payment_method: 'store_credit',
      credit_id: asUuid(credit.id),
      notes: `Store credit ${credit.code} applied to order`.trim(),
    });
    if (!creditResult.ok) {
      return { ok: false, error: 'Failed to record store credit' };
    }
    if (!creditResult.alreadyRecorded) {
      const consumed = await consumeStoreCredit(supabase, credit.id, credit.amount);
      if (!consumed.ok) {
        await supabase
          .from('booking_payments')
          .delete()
          .eq('payment_intent_id', reference);
        return { ok: false, error: 'The store credit balance is too low for this order.' };
      }
    }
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
                metadata: { source: 'overpay', booking_id: input.bookingId },
              },
              { idempotencyKey: `refund-overpay-${input.paymentIntentId}` }
            );
            if (refund.status === 'succeeded') {
              refundedAmount = refundCents / 100;
              recordedAmount = round2(billableCapture - refundedAmount);
            } else {
              // The money has not left yet, so keep the full amount on record
              // until Stripe says the refund is final.
              console.warn('Overpayment refund is not final yet:', refund.id, refund.status);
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
            performed_by: asUuid(input.performedBy),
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
            performed_by: asUuid(input.performedBy),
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

export type RecordStoreCreditTenderInput = {
  bookingId: string;
  creditId: string;
  code: string;
  amount: number;
};

export async function recordStoreCreditTender(
  input: RecordStoreCreditTenderInput
): Promise<{ ok: true; alreadyRecorded: boolean } | { ok: false; error: string }> {
  const amount = round2(Number(input.amount) || 0);
  if (!(amount > 0)) return { ok: false, error: 'Credit amount must be greater than zero' };
  // Keyed by booking and credit so the same balance can pay another booking,
  // while a repeated request for this booking still cannot apply it twice.
  const reference = `store-credit-apply-${input.bookingId}-${input.creditId}`;
  const inserted = await insertLedgerOnce({
    booking_id: input.bookingId,
    payment_intent_id: reference,
    amount,
    payment_type: 'store_credit',
    status: 'succeeded',
    payment_method: 'store_credit',
    credit_id: asUuid(input.creditId),
    notes: `Store credit ${input.code} applied to order`.trim(),
  });
  if (!inserted.ok) return { ok: false, error: inserted.error };
  if (!inserted.alreadyRecorded) {
    const consumed = await consumeStoreCredit(supabase, input.creditId, amount);
    if (!consumed.ok) {
      await supabase.from('booking_payments').delete().eq('payment_intent_id', reference);
      return { ok: false, error: 'The store credit balance is too low for this payment.' };
    }
  }
  return { ok: true, alreadyRecorded: inserted.alreadyRecorded };
}

export type TechnicianChargeInput = {
  bookingId: string;
  paymentIntentId: string;
  amount: number;
  notes?: string | null;
  performedBy?: string | null;
  performerMapId?: string | null;
};

export type TechnicianChargeResult =
  | { ok: false; error: string }
  | {
      ok: true;
      alreadyRecorded: boolean;
      amount: number;
      newTotalAmount: number;
      paidAmount: number;
      paymentStatus: string;
    };

/**
 * Record a technician's extra card charge once. The receipt row is the gate:
 * only the request that inserts it raises the job total, so a webhook retry
 * racing the confirm route cannot count the charge twice.
 */
export async function settleTechnicianCharge(
  input: TechnicianChargeInput
): Promise<TechnicianChargeResult> {
  const amount = round2(Number(input.amount) || 0);
  if (!(amount > 0)) return { ok: false, error: 'Payment amount must be greater than zero' };

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, total_amount, technician_notes')
    .eq('id', input.bookingId)
    .maybeSingle();
  if (bookingError || !booking) return { ok: false, error: 'Booking not found' };

  const inserted = await insertLedgerOnce({
    booking_id: input.bookingId,
    payment_intent_id: input.paymentIntentId,
    amount,
    payment_type: 'additional',
    status: 'succeeded',
    payment_method: 'card',
    notes: input.notes || null,
    performed_by: asUuid(input.performedBy),
    performer_map_id: input.performerMapId || null,
  });
  if (!inserted.ok) return { ok: false, error: inserted.error };

  const currentTotal = round2(Number(booking.total_amount) || 0);
  if (inserted.alreadyRecorded) {
    const balance = await recomputeLedgerBalance(input.bookingId);
    return {
      ok: true,
      alreadyRecorded: true,
      amount,
      newTotalAmount: balance.total || currentTotal,
      paidAmount: balance.paid,
      paymentStatus: balance.paymentStatus,
    };
  }

  const newTotalAmount = round2(currentTotal + amount);
  const existingNotes = booking.technician_notes || '';
  const timestamp = new Date().toLocaleString();
  const updatedNotes = existingNotes
    ? `${existingNotes}\n---\n[${timestamp}] Additional charge: $${amount.toFixed(2)}${input.notes ? ` - ${input.notes}` : ''}`
    : `[${timestamp}] Additional charge: $${amount.toFixed(2)}${input.notes ? ` - ${input.notes}` : ''}`;

  const { error: updateError } = await supabase
    .from('bookings')
    .update({ total_amount: newTotalAmount, technician_notes: updatedNotes })
    .eq('id', input.bookingId);
  if (updateError) {
    console.error('Failed to raise the booking total for an additional charge:', updateError);
    return { ok: false, error: 'Failed to update the booking total' };
  }

  const balance = await recomputeLedgerBalance(input.bookingId);
  return {
    ok: true,
    alreadyRecorded: false,
    amount,
    newTotalAmount,
    paidAmount: balance.paid,
    paymentStatus: balance.paymentStatus,
  };
}

export type SplitCardInput = {
  bookingId: string;
  paymentIntentId: string;
  amount: number;
  performedBy?: string | null;
  performerMapId?: string | null;
  notes?: string | null;
};

export type TenderSettlementResult =
  | { ok: false; error: string }
  | {
      ok: true;
      alreadyRecorded: boolean;
      amount: number;
      paid: number;
      total: number;
      paymentStatus: string;
    };

/** Record the card part of an in-store split once, keyed by the intent id. */
export async function settleSplitCard(input: SplitCardInput): Promise<TenderSettlementResult> {
  const amount = round2(Number(input.amount) || 0);
  if (!(amount > 0)) return { ok: false, error: 'Payment amount must be greater than zero' };

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id')
    .eq('id', input.bookingId)
    .maybeSingle();
  if (bookingError || !booking) return { ok: false, error: 'Booking not found' };

  const inserted = await insertLedgerOnce({
    booking_id: input.bookingId,
    payment_intent_id: input.paymentIntentId,
    amount,
    payment_method: 'card',
    payment_type: 'split_card',
    performed_by: asUuid(input.performedBy),
    performer_map_id: input.performerMapId || null,
    status: 'succeeded',
    notes: input.notes || null,
  });
  if (!inserted.ok) return { ok: false, error: inserted.error };

  const balance = await recomputeLedgerBalance(input.bookingId);
  return {
    ok: true,
    alreadyRecorded: inserted.alreadyRecorded,
    amount,
    paid: balance.paid,
    total: balance.total,
    paymentStatus: balance.paymentStatus,
  };
}

export type RestockingFeeInput = {
  bookingId: string;
  paymentIntentId: string;
  amount: number;
  paymentMethod?: string | null;
  metadata?: Record<string, unknown>;
};

/**
 * Record a captured late-cancellation fee once. It stays out of the job
 * balance (billablePaidAmount ignores restocking fees) but is still a ledger
 * row so refunds and audits can see it.
 */
export async function settleRestockingFee(
  input: RestockingFeeInput
): Promise<TenderSettlementResult> {
  const amount = round2(Number(input.amount) || 0);
  if (!(amount > 0)) return { ok: false, error: 'Payment amount must be greater than zero' };

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, metadata')
    .eq('id', input.bookingId)
    .maybeSingle();
  if (bookingError || !booking) return { ok: false, error: 'Booking not found' };

  const inserted = await insertLedgerOnce({
    booking_id: input.bookingId,
    payment_intent_id: input.paymentIntentId,
    amount,
    payment_type: 'restocking_fee',
    status: 'succeeded',
    payment_method: input.paymentMethod || 'card',
    notes: 'Late cancellation restocking fee charged to the card on file.',
  });
  if (!inserted.ok) return { ok: false, error: inserted.error };

  const existingMetadata = (booking.metadata || {}) as Record<string, unknown>;
  if (!inserted.alreadyRecorded && !existingMetadata.restocking_fee_payment_intent_id) {
    await supabase
      .from('bookings')
      .update({
        metadata: {
          ...existingMetadata,
          restocking_fee_payment_intent_id: input.paymentIntentId,
          restocking_fee_charged_at: new Date().toISOString(),
          restocking_fee_amount: amount,
          ...(input.metadata || {}),
        },
      })
      .eq('id', input.bookingId);
  }

  const balance = await recomputeLedgerBalance(input.bookingId);
  return {
    ok: true,
    alreadyRecorded: inserted.alreadyRecorded,
    amount,
    paid: balance.paid,
    total: balance.total,
    paymentStatus: balance.paymentStatus,
  };
}
