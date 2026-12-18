import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { IN_STORE_OPERATOR_ROLES, requireOperator } from "@/lib/admin-auth";
import { billablePaidAmount, round2, type LedgerRow } from "@/lib/payment-plans";
import { recomputeBookingBalance } from "@/lib/ledger";
import { writeJobConsoleAudit, type OperatorActor } from "@/lib/job-audit";
import { inStoreGateway } from "@/lib/in-store-gateway";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const MIN_CHARGE = 0.5;

/**
 * In-store split payment: part on a card, the rest in cash.
 *
 * This flow exists only behind an operator session at the job console. There is
 * no customer-facing route and no checkout link, so it cannot be started
 * online; the salesperson runs it at the counter with the customer present.
 *
 * Both parts are ordinary booking_payments rows, so the existing ledger,
 * balance and refund tools already see them:
 *   - card part: payment_type `split_card`, paid through a Stripe intent;
 *   - cash part: payment_type `split_cash`, recorded at the counter.
 */
type SplitAction = "card_intent" | "card_confirm" | "cash";

type SplitBooking = {
  id: string;
  total_amount: number | null;
  paid_amount: number | null;
  customer_email: string | null;
  customer_legal_name: string | null;
  metadata: Record<string, unknown> | null;
};

async function loadBooking(bookingId: string) {
  const { data, error } = await supabase
    .from("bookings")
    .select("id, total_amount, paid_amount, customer_email, customer_legal_name, metadata")
    .eq("id", bookingId)
    .maybeSingle();

  if (error) return { booking: null, error: "Could not read the job." };
  if (!data) return { booking: null, error: "Job not found" };
  return { booking: data as SplitBooking, error: null };
}

/** What the ledger says is still owed, not what the booking row guessed. */
async function outstandingFor(bookingId: string, total: number) {
  const { data: rows } = await supabase
    .from("booking_payments")
    .select("amount, status, payment_type")
    .eq("booking_id", bookingId);

  // Arrival and restocking fees are extra charges, not credit toward the job.
  const collected = billablePaidAmount(
    (rows || []).filter((row) => row.status === "succeeded") as LedgerRow[]
  );

  return round2(Math.max(0, total - Math.max(0, collected)));
}

async function actorFor(operator: { id: string; email: string | null; role: string }) {
  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, map_id")
    .eq("id", operator.id)
    .maybeSingle();

  const by = operator.email || operator.id;
  const actor: OperatorActor = {
    id: operator.id,
    email: by,
    role: operator.role,
    name: profile?.full_name || by,
    mapId: profile?.map_id || null,
  };
  return actor;
}

export async function POST(request: NextRequest) {
  // Salesperson or higher, and nobody else. A customer token is refused here
  // even if it reaches the endpoint, so the counter flow is staff-only.
  const auth = await requireOperator(request, { roles: IN_STORE_OPERATOR_ROLES });
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const action = body?.action as SplitAction | undefined;
  const bookingId = String(body?.bookingId || "");

  if (!action || !["card_intent", "card_confirm", "cash"].includes(action)) {
    return NextResponse.json({ error: "Unknown split-payment action" }, { status: 400 });
  }
  if (!bookingId) {
    return NextResponse.json({ error: "bookingId is required" }, { status: 400 });
  }

  const { booking, error: bookingError } = await loadBooking(bookingId);
  if (bookingError || !booking) {
    return NextResponse.json({ error: bookingError || "Job not found" }, { status: 404 });
  }

  const { stripe, blocked: gatewayBlocked } = inStoreGateway();
  const actor = await actorFor(auth.operator);
  const total = round2(Number(booking.total_amount || 0));
  const salesman = body?.salesman ? String(body.salesman).slice(0, 120) : null;
  const note = body?.note ? String(body.note).slice(0, 200) : null;

  try {
    if (action === "card_intent") {
      if (!stripe) {
        return NextResponse.json({ error: "Card payments are not configured." }, { status: 503 });
      }
      if (gatewayBlocked) return NextResponse.json({ error: gatewayBlocked }, { status: 503 });

      const amount = round2(Number(body?.amount));
      if (!(amount >= MIN_CHARGE)) {
        return NextResponse.json(
          { error: `The card part must be at least $${MIN_CHARGE.toFixed(2)}.` },
          { status: 400 }
        );
      }

      const outstanding = await outstandingFor(booking.id, total);
      if (!(outstanding > 0)) {
        return NextResponse.json({ error: "This job is already paid in full." }, { status: 400 });
      }
      if (amount > outstanding + 0.001) {
        return NextResponse.json(
          { error: `The card part cannot be more than the $${outstanding.toFixed(2)} still owed.` },
          { status: 400 }
        );
      }

      const cents = Math.round(amount * 100);

      // A double-click can leave two open intents for the same money. That is
      // harmless: only an intent whose charge succeeded can be confirmed, and
      // its id is unique in the ledger, so the card part is recorded once.
      const intent = await stripe.paymentIntents.create({
        amount: cents,
        currency: "usd",
        // An in-store sale takes the card in front of the salesperson. Only
        // card methods are offered so the counter flow cannot open a bank app
        // or a redirect page in the middle of the sale.
        payment_method_types: ["card"],
        description: `In-store split payment · job ${booking.id.slice(0, 8)}`,
        metadata: {
          type: "in_store_split_card",
          channel: "in_store",
          booking_id: booking.id,
          operator_id: auth.operator.id,
          operator_email: actor.email,
          salesman: salesman || "",
          note: note || "",
        },
      });

      return NextResponse.json(
        {
          clientSecret: intent.client_secret,
          paymentIntentId: intent.id,
          amount,
          outstanding,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (action === "card_confirm") {
      if (!stripe) {
        return NextResponse.json({ error: "Card payments are not configured." }, { status: 503 });
      }
      if (gatewayBlocked) return NextResponse.json({ error: gatewayBlocked }, { status: 503 });

      const paymentIntentId = String(body?.paymentIntentId || "");
      if (!paymentIntentId.startsWith("pi_")) {
        return NextResponse.json({ error: "A card payment reference is required." }, { status: 400 });
      }

      const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
      if (intent.metadata?.type !== "in_store_split_card" || intent.metadata?.booking_id !== booking.id) {
        return NextResponse.json(
          { error: "That card payment does not belong to this job." },
          { status: 400 }
        );
      }
      if (intent.status !== "succeeded") {
        return NextResponse.json(
          { error: "The card payment has not gone through yet.", status: intent.status },
          { status: 409 }
        );
      }

      const amount = round2(intent.amount / 100);

      // Check for a retried confirm before the balance check: the first confirm
      // already reduced the balance, and a retry must still report success.
      const { data: existingPayment } = await supabase
        .from("booking_payments")
        .select("id")
        .eq("payment_intent_id", paymentIntentId)
        .maybeSingle();
      if (existingPayment) {
        const balance = await recomputeBookingBalance(booking.id);
        return NextResponse.json(
          { ok: true, alreadyRecorded: true, amount, balance },
          { headers: { "Cache-Control": "no-store" } }
        );
      }

      const outstanding = await outstandingFor(booking.id, total);
      if (!(outstanding > 0)) {
        return NextResponse.json({ error: "This job is already paid in full." }, { status: 400 });
      }
      if (amount > outstanding + 0.001) {
        return NextResponse.json(
          { error: `The card part cannot be more than the $${outstanding.toFixed(2)} still owed.` },
          { status: 400 }
        );
      }

      // The card form sends only the intent id, so the salesman and note come
      // from the intent that the same operator just opened.
      const intentSalesman = salesman || intent.metadata?.salesman || null;
      const intentNote = note || intent.metadata?.note || null;
      const notes = [
        `In-store split (card) · job ${booking.id.slice(0, 8)}`,
        intentSalesman ? `salesman ${intentSalesman}` : null,
        intentNote,
        `by ${actor.email}`,
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 300);

      // The intent id is unique in the ledger, so a retried confirm records the
      // card part once.
      const { error: insertError } = await supabase.from("booking_payments").insert({
        booking_id: booking.id,
        amount,
        payment_intent_id: paymentIntentId,
        payment_method: "card",
        payment_type: "split_card",
        performed_by: auth.operator.id,
        performer_map_id: intentSalesman,
        status: "succeeded",
        notes,
      });

      if (insertError && !/duplicate key/i.test(insertError.message)) {
        return NextResponse.json({ error: insertError.message }, { status: 400 });
      }

      const balance = await recomputeBookingBalance(booking.id);
      if (!insertError) {
        await writeJobConsoleAudit(booking.id, actor, {
          action: "In-store split · card part",
          detail: `$${amount.toFixed(2)} on card · ${paymentIntentId}${intentSalesman ? ` · salesman ${intentSalesman}` : ""}`,
          metadata: {
            amount,
            tender: "card",
            payment_intent_id: paymentIntentId,
            salesman: intentSalesman,
            note: intentNote,
            balance_after: balance.paid,
          },
        });
      }

      return NextResponse.json(
        { ok: true, alreadyRecorded: Boolean(insertError), amount, balance },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // action === "cash"
    const amount = round2(Number(body?.amount));
    if (!(amount > 0)) {
      return NextResponse.json({ error: "The cash part must be more than zero." }, { status: 400 });
    }

    const outstanding = await outstandingFor(booking.id, total);
    if (!(outstanding > 0)) {
      return NextResponse.json({ error: "This job is already paid in full." }, { status: 400 });
    }
    if (amount > outstanding + 0.001) {
      return NextResponse.json(
        { error: `The cash part cannot be more than the $${outstanding.toFixed(2)} still owed.` },
        { status: 400 }
      );
    }

    const { error: insertError } = await supabase.from("booking_payments").insert({
      booking_id: booking.id,
      amount,
      payment_intent_id: `cash-${randomUUID()}`,
      payment_method: "cash",
      payment_type: "split_cash",
      performed_by: auth.operator.id,
      performer_map_id: salesman,
      status: "succeeded",
      notes: [
        `In-store split (cash) · job ${booking.id.slice(0, 8)}`,
        salesman ? `salesman ${salesman}` : null,
        note,
        `by ${actor.email}`,
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 300),
    });

    if (insertError) return NextResponse.json({ error: insertError.message }, { status: 400 });

    const balance = await recomputeBookingBalance(booking.id);
    await writeJobConsoleAudit(booking.id, actor, {
      action: "In-store split · cash part",
      detail: `$${amount.toFixed(2)} in cash${salesman ? ` · salesman ${salesman}` : ""}`,
      metadata: { amount, tender: "cash", salesman, note, balance_after: balance.paid },
    });

    return NextResponse.json(
      { ok: true, amount, balance },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("In-store split payment failed:", error);
    return NextResponse.json(
      { error: "The split payment could not be completed. Please try again." },
      { status: 500 }
    );
  }
}
