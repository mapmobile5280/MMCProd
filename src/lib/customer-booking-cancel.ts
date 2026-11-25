import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  chargeRestockingFee as chargeRestockingFeeDefault,
  isLateChange as isLateChangeDefault,
  releaseCardHoldsForBooking as releaseCardHoldsForBookingDefault,
} from "@/lib/card-on-file";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CANCELLABLE_STATUSES = ["pending", "confirmed"];

export type CancelFee =
  | { ok: true; amount: number; paymentIntentId: string; alreadyCharged: boolean }
  | { ok: false; error: string };

export type CancelBookingResult =
  | {
      ok: true;
      alreadyCancelled: boolean;
      lateChange: boolean;
      fee: CancelFee | null;
      holdReleased: number;
      status: "cancelled";
    }
  | { ok: false; status: number; error: string };

/**
 * Dependencies are injectable so the cancel rules can be tested without
 * replacing the shared card-on-file module (module mocks leak between test
 * files). Production calls this with none of them supplied.
 */
export type CancelBookingDeps = {
  store?: { from: typeof supabaseAdmin.from };
  isLateChange?: typeof isLateChangeDefault;
  chargeRestockingFee?: typeof chargeRestockingFeeDefault;
  releaseCardHoldsForBooking?: typeof releaseCardHoldsForBookingDefault;
};

/**
 * Cancels a customer's own appointment.
 *
 * The browser used to write `status: "cancelled"` straight through PostgREST,
 * which meant a paid job could not be cancelled at all (bookings_update_self
 * requires an unpaid/partial job), a late cancellation never charged the
 * agreed $20, and nothing was audited. The decision now happens here, from the
 * appointment being cancelled:
 *
 *   * inside 24 hours the job's own $20 hold is captured (or the card on file
 *     charged when no hold is open), exactly like a late reschedule;
 *   * with more notice the hold has nothing to cover, so it is released;
 *   * the cancellation itself always succeeds even if the fee needs an
 *     operator, and the outcome is recorded on the job and in the audit log.
 */
export async function cancelCustomerBooking({
  userId,
  bookingId,
  reason,
  deps,
}: {
  userId: string;
  bookingId: string;
  reason?: string | null;
  deps?: CancelBookingDeps;
}): Promise<CancelBookingResult> {
  const store = deps?.store ?? supabaseAdmin;
  const isLateChange = deps?.isLateChange ?? isLateChangeDefault;
  const chargeRestockingFee = deps?.chargeRestockingFee ?? chargeRestockingFeeDefault;
  const releaseCardHoldsForBooking =
    deps?.releaseCardHoldsForBooking ?? releaseCardHoldsForBookingDefault;

  if (!UUID.test(String(bookingId))) {
    return { ok: false, status: 404, error: "Booking not found" };
  }

  const { data: booking, error } = await store
    .from("bookings")
    .select("id, user_id, status, payment_status, booking_date, scheduled_time, metadata")
    .eq("id", bookingId)
    .maybeSingle();

  if (error) {
    console.error("Customer cancel lookup failed:", error);
    return { ok: false, status: 500, error: "Could not cancel the booking" };
  }
  if (!booking || booking.user_id !== userId) {
    return { ok: false, status: 404, error: "Booking not found" };
  }

  const metadata = { ...((booking.metadata || {}) as Record<string, unknown>) };
  const alreadyCancelled = booking.status === "cancelled";

  if (!alreadyCancelled && !CANCELLABLE_STATUSES.includes(String(booking.status))) {
    return {
      ok: false,
      status: 409,
      error: "This appointment can no longer be cancelled online. Please contact support.",
    };
  }

  const lateChange = alreadyCancelled
    ? Boolean(metadata.late_cancel_at)
    : isLateChange(booking.booking_date, booking.scheduled_time);

  if (!alreadyCancelled) {
    if (lateChange) {
      metadata.late_cancel_at = new Date().toISOString();
      metadata.late_cancel_from_date = booking.booking_date || null;
      metadata.late_cancel_from_time = booking.scheduled_time || null;
      metadata.restocking_fee_reason = "late_cancel";
    }
    if (reason) metadata.cancellation_reason = String(reason).slice(0, 500);

    const { error: updateError } = await store
      .from("bookings")
      .update({ status: "cancelled", metadata })
      .eq("id", booking.id);

    if (updateError) {
      console.error("Customer cancel update failed:", updateError);
      return { ok: false, status: 500, error: "Could not cancel the booking" };
    }
  }

  // Inside the window the job owes the fee; outside it the hold is void.
  let fee: CancelFee | null = null;
  let holdReleased = 0;

  if (lateChange) {
    const charged = await chargeRestockingFee({
      bookingId: booking.id,
      confirmedWithin24Hours: true,
    });
    fee = charged.ok
      ? {
          ok: true,
          amount: charged.amount,
          paymentIntentId: charged.paymentIntentId,
          alreadyCharged: charged.alreadyCharged,
        }
      : { ok: false, error: charged.error };
  } else {
    const released = await releaseCardHoldsForBooking(
      booking.id,
      "cancelled_outside_24h"
    );
    holdReleased = released.released;
  }

  const { error: auditError } = await store.from("audits").insert({
    performed_by: userId,
    action: "CANCEL",
    entity_type: "booking",
    entity_id: booking.id,
    metadata: {
      source: "customer_cancel",
      detail: `${booking.booking_date || "unscheduled"} ${booking.scheduled_time} cancelled`,
      from_date: booking.booking_date || null,
      from_time: booking.scheduled_time || null,
      late_change: lateChange,
      already_cancelled: alreadyCancelled,
      reason: reason || null,
      fee,
      hold_released: holdReleased,
    },
  });
  if (auditError) console.error("Customer cancel audit write failed:", auditError.message);

  return {
    ok: true,
    alreadyCancelled,
    lateChange,
    fee,
    holdReleased,
    status: "cancelled",
  };
}
