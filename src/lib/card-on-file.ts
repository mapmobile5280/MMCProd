import type Stripe from "stripe";
import { stripe, stripeGatewayBlocked } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { findOrCreateStripeCustomer } from "@/lib/stripe-customer";
import {
  CARD_ON_FILE_POLICY_VERSION,
  RESTOCKING_FEE,
} from "@/lib/restocking-policy";

type BookingForFee = {
  id: string;
  user_id?: string | null;
  customer_email?: string | null;
  customer_legal_name?: string | null;
  status?: string | null;
  scheduled_time?: string | null;
  metadata?: Record<string, any> | null;
};

export function hasCardOnFileConsent(metadata: Record<string, any> | null | undefined) {
  return metadata?.card_on_file_consent === true || metadata?.card_on_file_consent === "true";
}

function paymentMethodId(value: string | Stripe.PaymentMethod | null | undefined) {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/** Jobs that still depend on the card staying on file. */
export const CARD_REQUIRED_JOB_STATUSES = ["pending", "confirmed", "in_progress"] as const;

export const CARD_HOLD_PURPOSE = "restocking_fee_preauth";

export type ActiveJobSummary = {
  count: number;
  bookingIds: string[];
  /** Open jobs whose $20 hold can still cover a late change (window not closed). */
  holdBookingIds: string[];
};

/**
 * How many jobs of this customer are still open. An open job is what makes a
 * saved card required: the agreed restocking fee can only be collected while a
 * card is on file.
 */
export async function getActiveJobs(userId?: string | null): Promise<ActiveJobSummary> {
  if (!userId) return { count: 0, bookingIds: [], holdBookingIds: [] };

  const { data, error } = await supabaseAdmin
    .from("bookings")
    .select("id, booking_date, scheduled_time, metadata")
    .eq("user_id", userId)
    .in("status", [...CARD_REQUIRED_JOB_STATUSES]);

  if (error) {
    console.error("Could not check open jobs for card policy:", error);
    // Fail closed: do not let a card be removed if the check itself failed.
    throw new Error("Could not check open jobs");
  }

  const rows = (data || []) as Array<{
    id: string;
    booking_date?: string | null;
    scheduled_time?: string | null;
    metadata?: Record<string, unknown> | null;
  }>;

  // A job whose appointment and one-day settlement window are already in the
  // past can no longer incur the fee, so it needs no authorization. Neither does
  // a job that already paid it: holding another $20 against the same job would
  // take the money twice.
  const holdBookingIds = rows
    .filter(
      (row) =>
        row.scheduled_time &&
        row.scheduled_time !== "No Installation" &&
        !row.metadata?.restocking_fee_payment_intent_id &&
        isWithinSettlementWindow(row.booking_date, row.scheduled_time)
    )
    .map((row) => row.id);

  return { count: rows.length, bookingIds: rows.map((row) => row.id), holdBookingIds };
}

/**
 * Start of the appointment from the stored date and time window, or null when
 * the value cannot be read confidently.
 */
export function appointmentStartMs(
  bookingDate?: string | null,
  scheduledTime?: string | null
): number | null {
  if (!bookingDate || !scheduledTime || scheduledTime === "No Installation") return null;

  const match = scheduledTime.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!match) return null;

  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridiem = match[3]?.toLowerCase();
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (!Number.isFinite(hour) || hour > 23 || minute > 59) return null;

  const iso = `${bookingDate.slice(0, 10)}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`;
  const start = new Date(iso).getTime();
  return Number.isFinite(start) ? start : null;
}

/**
 * A job settles up to one day after its appointment. The $20 authorization has
 * to stay pullable for that whole window, so a late cancellation or reschedule
 * can still be collected after the appointment time has passed.
 */
export const SETTLEMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** True only when the appointment is still more than 24 hours away. */
export function isOutsideCancellationWindow(
  bookingDate?: string | null,
  scheduledTime?: string | null
): boolean {
  const start = appointmentStartMs(bookingDate, scheduledTime);
  if (start === null) return false;
  return start - Date.now() > SETTLEMENT_WINDOW_MS;
}

/**
 * True when the appointment being changed is already inside its 24-hour window
 * (or inside the day after it), so cancelling or moving it costs the fee.
 */
export function isLateChange(
  bookingDate?: string | null,
  scheduledTime?: string | null
): boolean {
  const start = appointmentStartMs(bookingDate, scheduledTime);
  return start !== null && Date.now() > start - SETTLEMENT_WINDOW_MS;
}

/**
 * The metadata a late reschedule leaves on the job.
 *
 * The marker is proof that this job's $20 may be collected even though it was
 * not cancelled, and it records the appointment the customer moved away from.
 */
export function lateRescheduleMetadata(
  metadata: Record<string, unknown> | null | undefined,
  bookingDate?: string | null,
  scheduledTime?: string | null
): Record<string, unknown> {
  return {
    ...(metadata || {}),
    late_reschedule_at: new Date().toISOString(),
    late_reschedule_from_date: bookingDate || null,
    late_reschedule_from_time: scheduledTime || null,
    restocking_fee_reason: "late_reschedule",
  };
}

export function settlementWindowClosesAt(
  bookingDate?: string | null,
  scheduledTime?: string | null
): number | null {
  const start = appointmentStartMs(bookingDate, scheduledTime);
  return start === null ? null : start + SETTLEMENT_WINDOW_MS;
}

/** True while the job can still be settled (appointment time plus one day). */
export function isWithinSettlementWindow(
  bookingDate?: string | null,
  scheduledTime?: string | null
): boolean {
  const closesAt = settlementWindowClosesAt(bookingDate, scheduledTime);
  return closesAt !== null && Date.now() <= closesAt;
}

export type CardHold = {
  paymentIntentId: string;
  amount: number;
  paymentMethodId: string | null;
  bookingId: string | null;
};

/** The job a hold was authorized for, read from the intent's own metadata. */
function holdBookingId(intent: Stripe.PaymentIntent): string | null {
  const id = intent.metadata?.booking_id;
  return id ? String(id) : null;
}

/**
 * Voids the customer's open $20 authorizations once the job no longer needs
 * them.
 *
 * A hold only ever covers one booking. That is what keeps two open jobs from
 * spending each other's authorization when one of them is changed late.
 */
async function cancelOpenCardHolds(
  customerId: string,
  reason: string,
  bookingIds?: string[]
) {
  if (!stripe || stripeGatewayBlocked()) return 0;

  const wanted = bookingIds ? new Set(bookingIds) : null;

  try {
    const intents = await stripe.paymentIntents.list({ customer: customerId, limit: 100 });
    const holds = intents.data.filter((intent) => {
      if (intent.status !== "requires_capture" || intent.metadata?.type !== "card_hold") return false;
      if (!wanted) return true;
      const bookingId = holdBookingId(intent);
      return Boolean(bookingId && wanted.has(bookingId));
    });

    let released = 0;
    for (const hold of holds) {
      try {
        await stripe.paymentIntents.cancel(hold.id, { cancellation_reason: "abandoned" });
        released += 1;
      } catch (error) {
        console.error(`Card hold ${hold.id} could not be voided (${reason}):`, error);
      }
    }

    return released;
  } catch (error) {
    console.error(`Could not list card holds (${reason}):`, error);
    return 0;
  }
}

export async function releaseCardHoldsForBooking(
  bookingId: string,
  reason: string,
  options: { keepWhileSettling?: boolean } = {}
): Promise<{ released: number; kept: boolean }> {
  if (!stripe || stripeGatewayBlocked()) return { released: 0, kept: false };

  try {
    const { data: booking } = await supabaseAdmin
      .from("bookings")
      .select("id, user_id, customer_email, customer_legal_name, booking_date, scheduled_time, metadata")
      .eq("id", bookingId)
      .maybeSingle();

    if (!booking) return { released: 0, kept: false };

    const metadata = (booking.metadata || {}) as Record<string, any>;
    if (metadata.restocking_fee_payment_intent_id) return { released: 0, kept: false };

    // Completion does not settle the card immediately: the job can still be
    // settled up to a day after the appointment, so the $20 stays pullable
    // until that window closes.
    if (options.keepWhileSettling && isWithinSettlementWindow(booking.booking_date, booking.scheduled_time)) {
      return { released: 0, kept: true };
    }

    const customer = await findOrCreateStripeCustomer({
      userId: booking.user_id,
      email: booking.customer_email,
      name: booking.customer_legal_name,
    });
    if (!customer) return { released: 0, kept: false };

    // Only this booking's own authorization is touched; another open job keeps
    // the hold that covers it.
    const released = await cancelOpenCardHolds(customer.id, reason, [bookingId]);
    return { released, kept: false };
  } catch (error) {
    console.error(`Could not release card holds for booking ${bookingId} (${reason}):`, error);
    return { released: 0, kept: false };
  }
}

/**
 * Voids holds left behind once every appointment and its one-day settlement
 * window is in the past. Runs when the customer looks at their saved cards, so
 * the $20 is returned without needing a scheduled job.
 */
export async function releaseSettledCardHolds({
  userId,
  email,
  name,
}: {
  userId?: string | null;
  email?: string | null;
  name?: string | null;
}): Promise<{ released: number }> {
  if (!stripe || !userId || stripeGatewayBlocked()) return { released: 0 };

  try {
    const active = await getActiveJobs(userId);
    if (active.count > 0) return { released: 0 };

    const { data: bookings, error } = await supabaseAdmin
      .from("bookings")
      .select("booking_date, scheduled_time")
      .eq("user_id", userId)
      .not("booking_date", "is", null)
      .order("booking_date", { ascending: false })
      .limit(10);

    if (error) {
      console.error("Could not check settlement windows for card holds:", error);
      return { released: 0 };
    }

    const now = Date.now();
    const stillSettling = (bookings || []).some((booking) => {
      const closesAt = settlementWindowClosesAt(booking.booking_date, booking.scheduled_time);
      return closesAt !== null && closesAt >= now;
    });
    if (stillSettling) return { released: 0 };

    const customer = await findOrCreateStripeCustomer({ userId, email, name });
    if (!customer) return { released: 0 };

    const released = await cancelOpenCardHolds(customer.id, "settlement_window_closed");
    return { released };
  } catch (error) {
    console.error("Could not release settled card holds:", error);
    return { released: 0 };
  }
}

/**
 * All $20 holds are manual-capture authorizations, the same shape as a tip
 * hold: nothing is charged when the hold is placed, and the backend can capture
 * it later (or it simply drops off).
 */
export async function findOpenCardHold(
  customerId: string,
  options: { methodId?: string | null; bookingId?: string | null } = {}
): Promise<Stripe.PaymentIntent | null> {
  if (!stripe || stripeGatewayBlocked()) return null;

  try {
    const intents = await stripe.paymentIntents.list({ customer: customerId, limit: 100 });
    return (
      intents.data.find(
        (intent) =>
          intent.status === "requires_capture" &&
          intent.metadata?.type === "card_hold" &&
          (!options.methodId || paymentMethodIdOf(intent.payment_method) === options.methodId) &&
          (!options.bookingId || holdBookingId(intent) === options.bookingId)
      ) || null
    );
  } catch (error) {
    console.error("Could not look up existing card holds:", error);
    return null;
  }
}

function paymentMethodIdOf(value: string | Stripe.PaymentMethod | null | undefined) {
  return paymentMethodId(value);
}

/**
 * Cancels a booking's old authorization when the card covering it is replaced,
 * so the same job never ends up with two live holds.
 */
async function releaseOtherCardHolds(
  customerId: string,
  keepMethodId: string,
  bookingIds: string[]
) {
  if (!stripe || bookingIds.length === 0 || stripeGatewayBlocked()) return;

  const wanted = new Set(bookingIds);

  try {
    const intents = await stripe.paymentIntents.list({ customer: customerId, limit: 100 });
    await Promise.all(
      intents.data
        .filter((intent) => {
          if (intent.status !== "requires_capture" || intent.metadata?.type !== "card_hold") return false;
          const bookingId = holdBookingId(intent);
          if (!bookingId || !wanted.has(bookingId)) return false;
          return paymentMethodIdOf(intent.payment_method) !== keepMethodId;
        })
        .map(async (intent) => {
          try {
            await stripe!.paymentIntents.cancel(intent.id);
          } catch (error) {
            console.error("Could not release a previous card hold:", error);
          }
        })
    );
  } catch (error) {
    console.error("Could not look up previous card holds:", error);
  }
}

/**
 * Places the $20 authorization that proves a newly chosen card can cover the
 * late-change fee.
 *
 * One hold is placed per open job, and each hold carries that job's id, so a
 * fee can only ever capture the authorization that was made for it. Adding an
 * extra card, or removing one that is not paying for a job, needs no hold.
 */
export async function placeCardHold({
  customerId,
  paymentMethodId: methodId,
  userId,
  bookingIds: requestedBookingIds,
}: {
  customerId: string;
  paymentMethodId: string;
  userId?: string | null;
  bookingIds: string[];
}): Promise<
  | { ok: true; holds: CardHold[]; amount: number }
  | { ok: false; error: string; status?: number; requiresAction?: boolean; clientSecret?: string }
> {
  if (!stripe) return { ok: false, error: "Stripe is not configured.", status: 503 };
  const gatewayBlocked = stripeGatewayBlocked();
  if (gatewayBlocked) return { ok: false, error: gatewayBlocked, status: 503 };

  const bookingIds = Array.from(new Set((requestedBookingIds || []).filter(Boolean)));
  if (bookingIds.length === 0) return { ok: true, holds: [], amount: 0 };

  const created: string[] = [];

  try {
    // A card swap moves a job's authorization to the new card instead of
    // leaving a stale one behind.
    await releaseOtherCardHolds(customerId, methodId, bookingIds);

    const holds: CardHold[] = [];
    for (const bookingId of bookingIds) {
      const existing = await findOpenCardHold(customerId, { methodId, bookingId });
      if (existing) {
        holds.push({
          paymentIntentId: existing.id,
          amount: RESTOCKING_FEE,
          paymentMethodId: methodId,
          bookingId,
        });
        continue;
      }

      const createHold = (askForExtendedHold: boolean) =>
        stripe!.paymentIntents.create({
          amount: Math.round(RESTOCKING_FEE * 100),
          currency: "usd",
          customer: customerId,
          payment_method: methodId,
          payment_method_types: ["card"],
          capture_method: "manual",
          confirm: true,
          // The customer is on screen choosing this card, so the bank may show a
          // prompt. Marking the hold off_session hides that prompt and fails.
          off_session: false,
          use_stripe_sdk: true,
          // An appointment can be more than 7 days away; ask the card network for
          // the longer hold when it supports one.
          ...(askForExtendedHold
            ? { payment_method_options: { card: { request_extended_authorization: "if_available" } } }
            : {}),
          description: `$${RESTOCKING_FEE.toFixed(2)} card authorization (not charged) — covers the late-change fee for job ${bookingId.slice(0, 8)}`,
          metadata: {
            type: "card_hold",
            purpose: CARD_HOLD_PURPOSE,
            user_id: userId || "",
            booking_id: bookingId,
            amount: String(RESTOCKING_FEE),
            policy_version: CARD_ON_FILE_POLICY_VERSION,
          },
        });

      // Extended authorization is not open to every account. When Stripe says
      // no, the plain 7-day hold is the right fallback rather than no hold.
      let intent: Stripe.PaymentIntent;
      try {
        intent = await createHold(true);
      } catch (extendedError: any) {
        if (extendedError?.code !== "payment_intent_invalid_parameter") throw extendedError;
        intent = await createHold(false);
      }

      // A bank can still ask the customer to approve the hold. Hand the client
      // back the intent so Stripe.js can show that prompt.
      if (intent.status === "requires_action") {
        return {
          ok: false,
          status: 402,
          requiresAction: true,
          clientSecret: intent.client_secret || undefined,
          error: `Your bank wants to approve the $${RESTOCKING_FEE.toFixed(2)} card authorization.`,
        };
      }

      created.push(intent.id);
      holds.push({
        paymentIntentId: intent.id,
        amount: RESTOCKING_FEE,
        paymentMethodId: methodId,
        bookingId,
      });
    }

    return { ok: true, holds, amount: RESTOCKING_FEE * holds.length };
  } catch (error: any) {
    // Never leave a half-placed set of holds on a card that is not becoming the
    // default card.
    await Promise.all(
      created.map(async (id) => {
        try {
          await stripe!.paymentIntents.cancel(id);
        } catch (cancelError) {
          console.error("Could not roll back a partial card hold:", cancelError);
        }
      })
    );
    if (error?.code === "authentication_required") {
      const pending = error?.payment_intent as Stripe.PaymentIntent | undefined;
      return {
        ok: false,
        status: 402,
        requiresAction: true,
        clientSecret: pending?.client_secret || undefined,
        error: `Your bank wants to approve the $${RESTOCKING_FEE.toFixed(2)} card authorization.`,
      };
    }

    return {
      ok: false,
      status: 402,
      error: error?.message || "That card could not be authorized.",
    };
  }
}


/**
 * Make the card used at checkout the customer's default so a later
 * cancellation fee has one unambiguous payment method to use.
 *
 * When that checkout card replaces a different card that was paying for jobs
 * that are still open, the same $20 authorization is placed for each of those
 * jobs. A first card, or the card that was already the default, adds nothing.
 */
export async function saveCardOnFileFromPaymentIntent(paymentIntent: Stripe.PaymentIntent) {
  if (!stripe) return { holds: 0, amount: 0 };
  if (stripeGatewayBlocked()) return { holds: 0, amount: 0 };
  const customerId =
    typeof paymentIntent.customer === "string"
      ? paymentIntent.customer
      : paymentIntent.customer?.id;
  const methodId = paymentMethodId(paymentIntent.payment_method);
  if (!customerId || !methodId) return { holds: 0, amount: 0 };

  const current = await stripe.customers.retrieve(customerId);
  const previousDefault = current.deleted
    ? null
    : paymentMethodId(current.invoice_settings?.default_payment_method);

  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: methodId },
  });

  if (!previousDefault || previousDefault === methodId) return { holds: 0, amount: 0 };

  const userId = paymentIntent.metadata?.user_id || null;
  if (!userId) return { holds: 0, amount: 0 };

  // The job being paid for at checkout was just charged on this card, so it
  // needs no authorization. Every other open job lost the card that covered it.
  const active = await getActiveJobs(userId);
  const checkoutBookingId = paymentIntent.metadata?.booking_id || null;
  const covered = active.holdBookingIds.filter((bookingId) => bookingId !== checkoutBookingId);
  if (covered.length === 0) return { holds: 0, amount: 0 };

  const placed = await placeCardHold({
    customerId,
    paymentMethodId: methodId,
    userId,
    bookingIds: covered,
  });

  return placed.ok
    ? { holds: placed.holds.length, amount: placed.amount }
    : { holds: 0, amount: 0, error: placed.error };
}

/**
 * Collects the $20 for late changes that the database recorded without a route
 * charging them.
 *
 * The late-change trigger stamps booking_date / scheduled_time changes made
 * straight through PostgREST, which never reaches a server action. That stamp is
 * proof the fee is owed, but money still has to move: this finds those jobs and
 * settles each one exactly like a late reschedule would (capture the job's own
 * hold, or charge the card on file). It is safe to run repeatedly — the fee is
 * recorded once per booking, and a job without consent or a card is left alone.
 */
export async function collectOwedLateChangeFees({
  userId,
  bookingId,
  limit = 5,
}: {
  userId?: string | null;
  bookingId?: string | null;
  limit?: number;
} = {}): Promise<{ collected: number; owed: number; collectedBookingIds: string[] }> {
  try {
    let query = supabaseAdmin
      .from("bookings")
      .select("id, booking_date, scheduled_time, metadata")
      .not("metadata->>late_reschedule_at", "is", null)
      .limit(25);

    if (userId) query = query.eq("user_id", userId);
    if (bookingId) query = query.eq("id", bookingId);

    const { data, error } = await query;
    if (error) {
      console.error("Could not look for uncollected late-change fees:", error);
      return { collected: 0, owed: 0, collectedBookingIds: [] };
    }

    const owed = ((data || []) as Array<{
      id: string;
      booking_date?: string | null;
      scheduled_time?: string | null;
      metadata?: Record<string, any> | null;
    }>).filter((booking) => {
      const meta = booking.metadata || {};
      if (meta.restocking_fee_payment_intent_id) return false;
      if (meta.restocking_fee_reason !== "late_reschedule") return false;

      // A late change that dropped the appointment is still settleable for one
      // day after the appointment it moved away from.
      const windowDate = booking.booking_date || meta.late_reschedule_from_date || null;
      const windowTime =
        booking.scheduled_time === "No Installation"
          ? meta.late_reschedule_from_time || null
          : booking.scheduled_time;

      return isWithinSettlementWindow(windowDate, windowTime);
    });

    const collectedBookingIds: string[] = [];
    for (const booking of owed.slice(0, Math.max(1, limit))) {
      const charged = await chargeRestockingFee({
        bookingId: booking.id,
        confirmedWithin24Hours: true,
      });
      if (charged.ok) collectedBookingIds.push(booking.id);
    }

    return { collected: collectedBookingIds.length, owed: owed.length, collectedBookingIds };
  } catch (error) {
    console.error("Could not collect uncollected late-change fees:", error);
    return { collected: 0, owed: 0, collectedBookingIds: [] };
  }
}

/**
 * Charge the agreed late-cancellation restocking fee to the card on file.
 *
 * This is deliberately a separate charge with its own ledger row and metadata.
 * It never counts toward the booking balance, and it only runs after an admin
 * confirms the cancellation was inside the 24-hour window.
 */
export async function chargeRestockingFee({
  bookingId,
  confirmedWithin24Hours,
}: {
  bookingId: string;
  confirmedWithin24Hours: boolean;
}): Promise<
  | { ok: true; alreadyCharged: boolean; paymentIntentId: string; amount: number }
  | { ok: false; error: string; status?: number; requiresAction?: boolean }
> {
  if (!stripe) return { ok: false, error: "Stripe is not configured.", status: 503 };
  const gatewayBlocked = stripeGatewayBlocked();
  if (gatewayBlocked) return { ok: false, error: gatewayBlocked, status: 503 };
  if (!confirmedWithin24Hours) {
    return {
      ok: false,
      error: "Confirm that the cancellation was inside the 24-hour window before charging.",
      status: 400,
    };
  }

  const { data: booking, error: bookingError } = await supabaseAdmin
    .from("bookings")
    .select("*")
    .eq("id", bookingId)
    .single();

  if (bookingError || !booking) {
    return { ok: false, error: "Booking not found.", status: 404 };
  }

  const chargeable = booking as BookingForFee;
  const metadata = chargeable.metadata || {};

  // A late reschedule costs the same $20 as a late cancellation. The console
  // marks that change in metadata before it asks for the charge.
  const rescheduledLate = !metadata.late_reschedule_at
    ? false
    : chargeable.status !== "cancelled";
  if (chargeable.status !== "cancelled" && !rescheduledLate) {
    return {
      ok: false,
      error: "Only a cancelled or late-rescheduled appointment can be charged this fee.",
      status: 400,
    };
  }

  if (!hasCardOnFileConsent(metadata)) {
    return {
      ok: false,
      error: "This booking does not have card-on-file consent for the restocking fee.",
      status: 400,
    };
  }

  if (metadata.restocking_fee_payment_intent_id) {
    return {
      ok: true,
      alreadyCharged: true,
      paymentIntentId: String(metadata.restocking_fee_payment_intent_id),
      amount: Number(metadata.restocking_fee_amount || RESTOCKING_FEE),
    };
  }

  // The booking metadata write can fail after Stripe has already captured the
  // charge. The payment ledger is written independently, so treat a successful
  // ledger row as authoritative and never create a second intent for it.
  const { data: existingFee, error: existingFeeError } = await supabaseAdmin
    .from("booking_payments")
    .select("payment_intent_id, amount")
    .eq("booking_id", bookingId)
    .eq("payment_type", "restocking_fee")
    .eq("status", "succeeded")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingFeeError) {
    console.error("Could not verify prior restocking fee payments:", existingFeeError);
    return {
      ok: false,
      error: "Could not verify whether the restocking fee was already charged. No charge was made.",
      status: 503,
    };
  }

  if (existingFee) {
    const existingIntentId = existingFee.payment_intent_id
      ? String(existingFee.payment_intent_id)
      : null;

    if (!existingIntentId) {
      return {
        ok: false,
        error:
          "A prior restocking fee payment is recorded without a Stripe payment id. No charge was made; reconcile it in Stripe before retrying.",
        status: 409,
      };
    }

    const existingAmount = Number(existingFee.amount || RESTOCKING_FEE);

    // Repair the missing metadata when possible, but do not make the response
    // depend on it: the ledger row already proves the charge happened.
    const { error: repairError } = await supabaseAdmin
      .from("bookings")
      .update({
        metadata: {
          ...metadata,
          restocking_fee_payment_intent_id: existingIntentId,
          restocking_fee_charged_at:
            metadata.restocking_fee_charged_at || new Date().toISOString(),
          restocking_fee_amount: existingAmount,
          restocking_fee_policy_version: CARD_ON_FILE_POLICY_VERSION,
        },
      })
      .eq("id", bookingId);

    if (repairError) {
      console.error("Restocking fee already charged but metadata repair failed:", repairError);
    }

    return {
      ok: true,
      alreadyCharged: true,
      paymentIntentId: existingIntentId,
      amount: existingAmount,
    };
  }

  // A late change that also dropped the appointment still costs the fee, and
  // the stamp from that change proves the job had one.
  const hadAppointment = Boolean(
    chargeable.scheduled_time && chargeable.scheduled_time !== "No Installation"
  );
  if (!hadAppointment && !rescheduledLate) {
    return { ok: false, error: "This booking has no installation appointment.", status: 400 };
  }

  let customer: Stripe.Customer | null = null;

  // Always start from the account: the card the customer has on file today is
  // the one that should be charged, not the card snapshot saved when the job was
  // booked. Changing a card never strands the fee.
  if (chargeable.user_id) {
    customer = await findOrCreateStripeCustomer({
      userId: chargeable.user_id,
      email: chargeable.customer_email,
      name: chargeable.customer_legal_name,
    });
  }

  const storedCustomerId = metadata.stripe_customer_id
    ? String(metadata.stripe_customer_id)
    : null;

  if (!customer && storedCustomerId) {
    const retrieved = await stripe.customers.retrieve(storedCustomerId);
    if (!retrieved.deleted) customer = retrieved;
  }

  if (!customer) {
    return { ok: false, error: "No Stripe customer is associated with this booking.", status: 400 };
  }

  async function resolveCardId(stripeCustomer: Stripe.Customer) {
    const defaultMethod = paymentMethodId(stripeCustomer.invoice_settings?.default_payment_method);
    if (defaultMethod) return defaultMethod;
    const methods = await stripe!.paymentMethods.list({ customer: stripeCustomer.id, type: "card", limit: 100 });
    return methods.data[0]?.id || null;
  }

  let methodId = await resolveCardId(customer);

  // Older bookings may point at a Stripe customer that predates the account's
  // current one; use it when the current customer has no card at all.
  if (!methodId && storedCustomerId && storedCustomerId !== customer.id) {
    const stored = await stripe.customers.retrieve(storedCustomerId);
    if (!stored.deleted) {
      customer = stored;
      methodId = await resolveCardId(stored);
    }
  }

  if (!methodId) {
    return {
      ok: false,
      error: "No saved card is available for this customer. Collect the fee another way.",
      status: 400,
    };
  }

  const attempt = Math.max(1, Number(metadata.restocking_fee_attempt || 0) + 1);
  const idempotencyKey = `restocking-fee-${bookingId}-${attempt}`;

  /**
   * Records a captured fee in one place: booking metadata first (best effort),
   * then the ledger row that actually proves the money moved.
   */
  async function recordChargedFee(intentId: string) {
    const now = new Date().toISOString();
    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        metadata: {
          ...metadata,
          restocking_fee_payment_intent_id: intentId,
          restocking_fee_charged_at: now,
          restocking_fee_amount: RESTOCKING_FEE,
          restocking_fee_policy_version: CARD_ON_FILE_POLICY_VERSION,
          restocking_fee_attempt: attempt,
        },
      })
      .eq("id", bookingId);

    if (updateError) {
      console.error("Restocking fee charged but booking metadata update failed:", updateError);
    }

    const { data: existingPayment } = await supabaseAdmin
      .from("booking_payments")
      .select("id")
      .eq("payment_intent_id", intentId)
      .maybeSingle();

    if (!existingPayment) {
      const { error: ledgerError } = await supabaseAdmin.from("booking_payments").insert({
        booking_id: bookingId,
        payment_intent_id: intentId,
        amount: RESTOCKING_FEE,
        payment_type: "restocking_fee",
        status: "succeeded",
        payment_method: "card",
        notes: "Late cancellation restocking fee charged to the card on file.",
      });
      if (ledgerError) console.error("Failed to record restocking fee in the ledger:", ledgerError);
    }
  }

  // If the customer already authorized $20 for this job while changing their
  // card, capture that hold instead of charging the same card a second time.
  // A hold that belongs to another open job is never touched.
  let openHold = await findOpenCardHold(customer.id, { bookingId });
  if (!openHold && storedCustomerId && storedCustomerId !== customer.id) {
    // Older bookings may point at an earlier customer; its hold still covers
    // this job and must be used instead of charging the card again.
    openHold = await findOpenCardHold(storedCustomerId, { bookingId });
  }
  if (openHold) {
    // A hold is only spendable inside its authorization window. Past the
    // deadline the money is already released, so the charge must not be tried.
    let captureBefore: number | null = null;
    try {
      const held = await stripe.paymentIntents.retrieve(openHold.id, { expand: ["latest_charge"] });
      const charge = held.latest_charge;
      captureBefore =
        charge && typeof charge !== "string"
          ? charge.payment_method_details?.card?.capture_before ?? null
          : null;
    } catch (readError) {
      console.error("Could not read the card hold deadline:", readError);
    }

    const holdExpired = captureBefore !== null && captureBefore * 1000 <= Date.now();

    if (holdExpired) {
      // Release the dead authorization, then charge the card normally below.
      try {
        await stripe.paymentIntents.cancel(openHold.id, { cancellation_reason: "abandoned" });
      } catch (cancelError) {
        console.error("Could not release an expired card hold:", cancelError);
      }
    } else {
      const captureMetadata = {
        ...openHold.metadata,
        type: "restocking_fee",
        booking_id: bookingId,
        user_id: chargeable.user_id || "",
        policy_version: CARD_ON_FILE_POLICY_VERSION,
      };

      const captureOnce = () =>
        stripe!.paymentIntents.capture(openHold.id, { metadata: captureMetadata }, {
          // Two requests settling the same job at once cannot capture it twice.
          idempotencyKey: `capture-card-hold-${openHold.id}`,
        });

      try {
        const captured = await captureOnce();
        await recordChargedFee(captured.id);
        return { ok: true, alreadyCharged: false, paymentIntentId: captured.id, amount: RESTOCKING_FEE };
      } catch (captureError) {
        console.error("Card hold capture failed; checking the intent before charging again:", captureError);

        // The same key makes the retry safe: it returns the first result instead
        // of capturing twice.
        try {
          const captured = await captureOnce();
          await recordChargedFee(captured.id);
          return { ok: true, alreadyCharged: false, paymentIntentId: captured.id, amount: RESTOCKING_FEE };
        } catch (retryError) {
          console.error("Card hold capture retry failed:", retryError);
        }

        // A hold another request already captured still means this job is paid.
        try {
          const after = await stripe.paymentIntents.retrieve(openHold.id);
          if (after.status === "succeeded") {
            await recordChargedFee(after.id);
            return {
              ok: true,
              alreadyCharged: true,
              paymentIntentId: after.id,
              amount: RESTOCKING_FEE,
            };
          }

          // The authorization is still open, so a fresh charge would take the
          // money twice if the capture later lands.
          if (after.status === "requires_capture") {
            return {
              ok: false,
              status: 409,
              error: "The card authorization could not be captured yet. Try again in a moment.",
            };
          }
        } catch (retrieveError) {
          // The intent cannot be read, so its state is unknown. Charging now
          // risks a second $20; stop instead.
          console.error("Could not re-read the card hold after a capture error:", retrieveError);
          return {
            ok: false,
            status: 409,
            error: "The card authorization could not be confirmed. Check Stripe before charging this job again.",
          };
        }

        // Only a canceled or expired hold falls through to a normal charge.
        console.error("Saved card hold is no longer valid; charging the card instead:");
      }
    }
  }

  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: Math.round(RESTOCKING_FEE * 100),
        currency: "usd",
        customer: customer.id,
        payment_method: methodId,
        payment_method_types: ["card"],
        off_session: true,
        confirm: true,
        description: `Late cancellation restocking fee — booking ${bookingId}`,
        receipt_email: chargeable.customer_email || undefined,
        metadata: {
          type: "restocking_fee",
          booking_id: bookingId,
          user_id: chargeable.user_id || "",
          policy_version: CARD_ON_FILE_POLICY_VERSION,
          amount: String(RESTOCKING_FEE),
        },
      },
      { idempotencyKey }
    );

    await recordChargedFee(intent.id);

    return {
      ok: true,
      alreadyCharged: false,
      paymentIntentId: intent.id,
      amount: RESTOCKING_FEE,
    };
  } catch (error: any) {
    const message =
      error?.code === "authentication_required"
        ? "The saved card requires customer authentication. Send the customer a payment link instead."
        : error?.message || "The card could not be charged.";

    await supabaseAdmin
      .from("bookings")
      .update({
        metadata: {
          ...metadata,
          restocking_fee_attempt: attempt,
          restocking_fee_last_error: message,
          restocking_fee_last_attempt_at: new Date().toISOString(),
        },
      })
      .eq("id", bookingId);

    return {
      ok: false,
      error: message,
      status: error?.code === "authentication_required" ? 402 : 402,
      requiresAction: error?.code === "authentication_required",
    };
  }
}
