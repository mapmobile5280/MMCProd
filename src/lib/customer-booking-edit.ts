import { supabaseAdmin } from "@/lib/supabase-admin";
import { findBookingSlotConflict } from "@/lib/availability-server";
import {
  chargeRestockingFee,
  isLateChange,
  lateRescheduleMetadata,
  releaseCardHoldsForBooking,
} from "@/lib/card-on-file";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What the booking page is allowed to send when a customer edits their own job.
 *
 * appointment and money columns are deliberately absent: the appointment is
 * passed separately so the fee is calculated from it, and money totals are
 * never client-writable, even while the job is unpaid. Fields that decide
 * whether money has been paid (payment_status, paid_amount, status, user_id)
 * and the metadata that records the fee are never client-writable.
 */
const UUID_FIELDS = ["vehicle_id", "address_id", "service_id"] as const;
const TEXT_FIELDS = [
  "vehicle_make",
  "vehicle_model",
  "customer_legal_name",
  "customer_preferred_name",
  "address_type",
  "tech_contact_phone",
  "install_type",
] as const;
const MONEY_FIELDS = ["total_amount", "tax_amount", "fee_amount"] as const;

export type CustomerBookingFee =
  | { ok: true; amount: number; paymentIntentId: string; alreadyCharged: boolean }
  | { ok: false; error: string };

export type CustomerBookingEditResult =
  | {
      ok: true;
      changed: boolean;
      moved: boolean;
      lateChange: boolean;
      /** True when the job is already paid, so its totals were left untouched. */
      moneyLocked: boolean;
      /** A paid job whose price the edit changed; never silently absorbed. */
      priceChange: {
        requestedTotal: number;
        paidTotal: number;
        difference: number;
      } | null;
      fee: CustomerBookingFee | null;
      booking: Record<string, any>;
    }
  | { ok: false; status: number; error: string };

function cleanValue(field: string, value: unknown): unknown {
  if ((UUID_FIELDS as readonly string[]).includes(field)) {
    if (value === null || value === "") return null;
    const text = String(value);
    return UUID.test(text) ? text : undefined;
  }

  // Money columns are never client-writable, even while a job is unpaid.
  // Checkout prices the booking on the server, so a browser cannot lower it.
  if ((MONEY_FIELDS as readonly string[]).includes(field)) return undefined;

  if (field === "vehicle_year") {
    if (value === null || value === "") return null;
    const year = Number(value);
    return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : undefined;
  }

  if (field === "business_install_authorized") return Boolean(value);

  if ((TEXT_FIELDS as readonly string[]).includes(field)) {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text || null;
  }

  return undefined;
}

/**
 * Applies the customer's own edit to their booking in one server-side write.
 *
 * Two things make this a server job rather than a browser update:
 *
 *   * A paid job cannot be updated through PostgREST (bookings_update_self
 *     requires payment_status in ('unpaid','partial')), which used to move the
 *     appointment and then fail to save the rest of the edit. The whole edit now
 *     succeeds together, and a paid job's totals are left alone instead of being
 *     rewritten by the client.
 *   * The appointment and its fee metadata are decided here, from the job being
 *     moved, so the browser never writes the marker that proves a late change.
 */
export async function applyCustomerBookingEdit({
  userId,
  bookingId,
  bookingDate,
  scheduledTime,
  updates,
}: {
  userId: string;
  bookingId: string;
  bookingDate?: string | null;
  scheduledTime?: string | null;
  updates?: Record<string, unknown> | null;
}): Promise<CustomerBookingEditResult> {
  if (!UUID.test(String(bookingId))) {
    return { ok: false, status: 404, error: "Booking not found" };
  }

  const time = String(scheduledTime || "").trim();
  if (!time) {
    return { ok: false, status: 400, error: "A date and time are required" };
  }

  const productOnly = time === "No Installation";
  const rawDate = bookingDate ? String(bookingDate).slice(0, 10) : null;
  if (!productOnly && (!rawDate || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate))) {
    return { ok: false, status: 400, error: "A date and time are required" };
  }
  const date = productOnly ? null : rawDate;

  const { data: booking, error } = await supabaseAdmin
    .from("bookings")
    .select("id, user_id, status, payment_status, booking_date, scheduled_time, total_amount, service_id, metadata")
    .eq("id", bookingId)
    .maybeSingle();

  if (error) {
    console.error("Customer booking edit lookup failed:", error);
    return { ok: false, status: 500, error: "Could not save the booking" };
  }
  if (!booking || booking.user_id !== userId) {
    return { ok: false, status: 404, error: "Booking not found" };
  }
  if (!["pending", "confirmed"].includes(String(booking.status))) {
    return {
      ok: false,
      status: 400,
      error: "Only a pending or confirmed appointment can be changed.",
    };
  }

  const requestedService =
    updates && Object.prototype.hasOwnProperty.call(updates, "service_id")
      ? cleanValue("service_id", updates.service_id)
      : undefined;
  if (
    requestedService !== undefined &&
    requestedService !== (booking.service_id ?? null)
  ) {
    return {
      ok: false,
      status: 409,
      error:
        "To change your installation package, cancel this booking and place a new order.",
    };
  }

  const metadata = (booking.metadata || {}) as Record<string, any>;
  const currentDate = booking.booking_date ? String(booking.booking_date).slice(0, 10) : null;
  const currentTime = String(booking.scheduled_time || "");
  const moved = currentDate !== date || currentTime !== time;

  if (moved && !productOnly && date) {
    const slotCheck = await findBookingSlotConflict(supabaseAdmin, {
      bookingDate: date,
      scheduledTime: time,
      excludeBookingId: booking.id,
    });
    if (slotCheck.error) {
      return { ok: false, status: 503, error: slotCheck.error };
    }
    if (slotCheck.conflict) {
      return {
        ok: false,
        status: 409,
        error: "That time slot is no longer available. Please choose another time.",
      };
    }
  }

  // A paid job keeps the totals it was paid on; the customer can still correct
  // their details or move the appointment.
  const moneyLocked = String(booking.payment_status) === "paid";
  const fields: Record<string, unknown> = {};

  for (const [field, value] of Object.entries(updates || {})) {
    if (moneyLocked && (MONEY_FIELDS as readonly string[]).includes(field)) continue;
    const cleaned = cleanValue(field, value);
    if (cleaned !== undefined) fields[field] = cleaned;
  }

  // The saved total is the price the server charged. A different number from
  // the browser is never written; it is flagged for the office instead.
  const paidTotal = Math.round(Number(booking.total_amount || 0) * 100) / 100;
  let priceChange: { requestedTotal: number; paidTotal: number; difference: number } | null = null;
  if (updates?.total_amount !== undefined) {
    const requested = Number(updates.total_amount);
    if (Number.isFinite(requested)) {
      const requestedTotal = Math.round(requested * 100) / 100;
      const difference = Math.round((requestedTotal - paidTotal) * 100) / 100;
      if (Math.abs(difference) >= 0.01) {
        priceChange = { requestedTotal, paidTotal, difference };
      }
    }
  }

  const hasFieldChanges = Object.keys(fields).length > 0;
  if (!moved && !hasFieldChanges && !priceChange) {
    return {
      ok: true,
      changed: false,
      moved: false,
      lateChange: false,
      moneyLocked,
      priceChange: null,
      fee: null,
      booking,
    };
  }

  // The fee depends on how much notice the appointment being moved got, not on
  // where it is going.
  const lateChange = moved && isLateChange(booking.booking_date, booking.scheduled_time);
  let nextMetadata = lateChange
    ? lateRescheduleMetadata(booking.metadata, booking.booking_date, booking.scheduled_time)
    : null;

  if (priceChange) {
    nextMetadata = {
      ...(nextMetadata || booking.metadata || {}),
      edit_price_change: {
        ...priceChange,
        requested_at: new Date().toISOString(),
      },
    };
  }

  const { data: saved, error: updateError } = await supabaseAdmin
    .from("bookings")
    .update({
      ...fields,
      ...(moved ? { booking_date: date, scheduled_time: time } : {}),
      ...(nextMetadata ? { metadata: nextMetadata } : {}),
    })
    .eq("id", booking.id)
    .eq("user_id", userId)
    .select()
    .single();

  if (updateError || !saved) {
    console.error("Customer booking edit update failed:", updateError);
    return { ok: false, status: 500, error: "Could not save the booking" };
  }

  const auditRows: Array<Record<string, unknown>> = [];
  if (moved) {
    auditRows.push({
      performed_by: userId,
      action: "RESCHEDULE",
      entity_type: "booking",
      entity_id: booking.id,
      metadata: {
        source: "customer_reschedule",
        detail: `${booking.booking_date || "unscheduled"} ${booking.scheduled_time} → ${
          date || "No Installation"
        } ${time}`,
        from_date: booking.booking_date || null,
        from_time: booking.scheduled_time || null,
        to_date: date,
        to_time: time,
        late_change: lateChange,
      },
    });
  }
  if (hasFieldChanges || priceChange) {
    auditRows.push({
      performed_by: userId,
      action: "UPDATE_BOOKING",
      entity_type: "booking",
      entity_id: booking.id,
      metadata: {
        source: "customer_edit",
        type: "edit",
        changes: fields,
        moved,
        money_locked: moneyLocked,
        price_change: priceChange,
      },
    });
  }

  if (auditRows.length > 0) {
    const { error: auditError } = await supabaseAdmin.from("audits").insert(auditRows);
    if (auditError) console.error("Customer edit audit write failed:", auditError.message);
  }

  // Inside the window the job's own hold is captured, or the current card is
  // charged when no hold is open. With more notice the hold is released, unless
  // an earlier late change already made this job owe the fee.
  let fee: CustomerBookingFee | null = null;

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
  } else if (moved && !metadata.late_reschedule_at) {
    await releaseCardHoldsForBooking(booking.id, "customer_rescheduled_outside_24h");
  }

  return {
    ok: true,
    changed: true,
    moved,
    lateChange,
    moneyLocked,
    priceChange,
    fee,
    booking: saved,
  };
}
