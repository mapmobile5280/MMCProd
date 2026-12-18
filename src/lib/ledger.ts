import { createClient } from "@supabase/supabase-js";
import { billablePaidAmount, round2, type LedgerRow } from "@/lib/payment-plans";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * The ledger is the balance: every payment, refund and manual entry is a row in
 * booking_payments, so the balance is always recomputed from those rows instead
 * of being incremented by hand.
 *
 * Only succeeded rows count. A pending card refund does not lower the balance
 * until Stripe says it went through.
 */
export async function recomputeBookingBalance(bookingId: string) {
  const { data: booking } = await supabase
    .from("bookings")
    .select("total_amount")
    .eq("id", bookingId)
    .maybeSingle();

  const { data: rows } = await supabase
    .from("booking_payments")
    .select("amount, status, payment_type")
    .eq("booking_id", bookingId);

  // Arrival fees and restocking fees are separate charges, never credit
  // toward the job total. The same rule as checkout, so every screen agrees.
  const collected = round2(
    billablePaidAmount(
      (rows || []).filter((row) => row.status === "succeeded") as LedgerRow[]
    )
  );
  // Refunds can never push the balance below zero, whatever the ledger says.
  const paid = Math.max(0, collected);

  const total = round2(Number(booking?.total_amount || 0));
  const paymentStatus = paid <= 0 ? "unpaid" : paid + 0.001 >= total ? "paid" : "partial";

  await supabase
    .from("bookings")
    .update({
      paid_amount: paid,
      payment_status: paymentStatus,
      ...(paymentStatus === "paid" ? { status: "confirmed" } : {}),
    })
    .eq("id", bookingId);

  return { paid, total, paymentStatus };
}
