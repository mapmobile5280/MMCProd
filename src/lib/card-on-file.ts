import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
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

/**
 * Make the card used at checkout the customer's default so a later
 * cancellation fee has one unambiguous payment method to use.
 */
export async function saveCardOnFileFromPaymentIntent(paymentIntent: Stripe.PaymentIntent) {
  if (!stripe) return;
  const customerId =
    typeof paymentIntent.customer === "string"
      ? paymentIntent.customer
      : paymentIntent.customer?.id;
  const methodId = paymentMethodId(paymentIntent.payment_method);
  if (!customerId || !methodId) return;

  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: methodId },
  });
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

  if (chargeable.status !== "cancelled") {
    return { ok: false, error: "Only cancelled appointments can be charged this fee.", status: 400 };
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

  if (!chargeable.scheduled_time || chargeable.scheduled_time === "No Installation") {
    return { ok: false, error: "This booking has no installation appointment.", status: 400 };
  }

  let customer: Stripe.Customer | null = null;
  const storedCustomerId = metadata.stripe_customer_id
    ? String(metadata.stripe_customer_id)
    : null;

  if (storedCustomerId) {
    const retrieved = await stripe.customers.retrieve(storedCustomerId);
    if (!retrieved.deleted) customer = retrieved;
  }

  if (!customer) {
    customer = await findOrCreateStripeCustomer({
      userId: chargeable.user_id,
      email: chargeable.customer_email,
      name: chargeable.customer_legal_name,
    });
  }

  if (!customer) {
    return { ok: false, error: "No Stripe customer is associated with this booking.", status: 400 };
  }

  let methodId = paymentMethodId(customer.invoice_settings?.default_payment_method);
  if (!methodId) {
    const methods = await stripe.paymentMethods.list({ customer: customer.id, type: "card" });
    methodId = methods.data[0]?.id || null;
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

    const now = new Date().toISOString();
    const nextMetadata = {
      ...metadata,
      restocking_fee_payment_intent_id: intent.id,
      restocking_fee_charged_at: now,
      restocking_fee_amount: RESTOCKING_FEE,
      restocking_fee_policy_version: CARD_ON_FILE_POLICY_VERSION,
      restocking_fee_attempt: attempt,
    };

    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({ metadata: nextMetadata })
      .eq("id", bookingId);

    if (updateError) {
      console.error("Restocking fee charged but booking metadata update failed:", updateError);
    }

    const { data: existingPayment } = await supabaseAdmin
      .from("booking_payments")
      .select("id")
      .eq("payment_intent_id", intent.id)
      .maybeSingle();

    if (!existingPayment) {
      const { error: ledgerError } = await supabaseAdmin.from("booking_payments").insert({
        booking_id: bookingId,
        payment_intent_id: intent.id,
        amount: RESTOCKING_FEE,
        payment_type: "restocking_fee",
        status: "succeeded",
        payment_method: "card",
        notes: "Late cancellation restocking fee charged to the card on file.",
      });
      if (ledgerError) console.error("Failed to record restocking fee in the ledger:", ledgerError);
    }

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
