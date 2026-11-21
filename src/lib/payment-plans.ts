/**
 * Payment rules:
 *  - full:    the whole balance is paid at checkout
 *  - deposit: 30% of the booking total is due to schedule, the rest later
 *  - arrival: 30% down plus the flat $10 arrival fee is due at booking, the
 *             rest is paid when the technician arrives
 *
 * The arrival fee is never charged on its own: it only exists as part of a
 * pay-on-arrival installation job, on top of the 30% down payment, and it is
 * never credited toward the booking total.
 *
 * A booking may receive any number of partial payments, but it only counts as
 * booked once the full total is settled, the 30% deposit is paid, or the
 * pay-on-arrival amount (30% + fee) is paid.
 */
export type PaymentPlan = 'full' | 'deposit' | 'arrival';

export type LedgerRow = {
  amount: number | string | null;
  payment_type?: string | null;
};

export const DEPOSIT_RATE = 0.3;

/**
 * Flat convenience fee for choosing pay-on-arrival. It is a separate charge:
 * it is not part of the 30% down payment and it is not credited toward the
 * booking total, which stays fully due when the technician arrives.
 */
export const ARRIVAL_FEE = 10;

export function round2(value: number) {
  return Math.round(value * 100) / 100;
}

/**
 * What pay-on-arrival requires today: the 30% down payment plus the flat
 * arrival fee. The fee is not part of, and is not credited toward, the total.
 */
export function arrivalDue(total: number, paid = 0) {
  return round2(depositDue(total, paid) + ARRIVAL_FEE);
}

/** 30% of the booking total, rounded to cents. */
export function depositFor(total: number) {
  const amount = Number(total || 0);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return round2(amount * DEPOSIT_RATE);
}

/** The down payment still owed, accounting for anything already paid. */
export function depositDue(total: number, paid = 0) {
  return round2(Math.max(0, depositFor(total) - Number(paid || 0)));
}

/** Remaining balance after the down payment (or the whole total for arrival). */
export function balanceAfterDeposit(total: number, paid = 0) {
  return round2(Math.max(0, Number(total || 0) - Number(paid || 0) - depositDue(total, paid)));
}

/**
 * What a plan charges today: the whole total, the 30% down payment, the down
 * payment plus the arrival fee, or a customer-entered partial amount. Checkout
 * and the payment API both read this, so the four plans cannot disagree.
 */
export function planAmountDue(
  plan: 'full' | 'deposit' | 'arrival' | 'partial',
  total: number,
  partialAmount = 0
) {
  const amount = Number(total || 0);
  if (plan === 'deposit') return depositDue(amount);
  if (plan === 'arrival') return arrivalDue(amount);
  if (plan === 'partial') return round2(Math.max(0, Number(partialAmount) || 0));
  return round2(amount);
}

/**
 * What the payment ledger says has been paid toward the booking total. Arrival
 * convenience fees are excluded: they are charged on top of the total and are
 * never credited toward it.
 */
export function billablePaidAmount(rows: LedgerRow[] | null | undefined) {
  return round2(
    (rows || [])
      // Arrival fees and late-cancellation restocking fees are separate
      // charges; neither is credited toward the booking total.
      .filter((row) => row.payment_type !== 'arrival_fee' && row.payment_type !== 'restocking_fee')
      .reduce((sum, row) => sum + Number(row.amount || 0), 0)
  );
}
