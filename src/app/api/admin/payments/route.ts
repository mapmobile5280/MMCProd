import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireOperator } from "@/lib/admin-auth";
import { round2 } from "@/lib/payment-plans";
import { stripe, stripeGatewayBlocked } from "@/lib/stripe";
import { createReviewOrder } from "@/lib/payment-records";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

type LedgerRow = {
  source_system?: string | null;
  entry_type?: string | null;
  tender?: string | null;
  amount?: number | string | null;
  status?: string | null;
  created_at?: string | null;
};

function isMissingTable(error: { code?: string; message?: string } | null | undefined) {
  return Boolean(
    error &&
      (error.code === "42P01" ||
        error.code === "42703" ||
        /does not exist|schema cache/i.test(error.message || ""))
  );
}

async function loadPaymentsData() {
  const [reviewResult, disputeBookingsResult, disputeRowsResult, webhookResult, ledgerResult, creditsResult, refsResult] =
    await Promise.all([
      supabase
        .from("bookings")
        .select("id, customer_legal_name, customer_email, total_amount, paid_amount, payment_status, created_at, metadata")
        .eq("metadata->>needs_review", "true")
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("bookings")
        .select("id, customer_legal_name, customer_email, total_amount, paid_amount, status, metadata")
        .eq("metadata->>dispute_open", "true")
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("booking_payments")
        .select("id, booking_id, amount, payment_method, status, payment_intent_id, notes, created_at")
        .eq("payment_type", "dispute")
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("stripe_webhook_events")
        .select("event_id, event_type, status, error, updated_at")
        .eq("status", "failed")
        .order("updated_at", { ascending: false })
        .limit(50),
      supabase
        .from("money_ledger")
        .select("source_system, ledger_id, order_ref, customer_name, amount, tender, entry_type, status, reference, description, created_at")
        .order("created_at", { ascending: false })
        .limit(5000),
      supabase
        .from("store_credits")
        .select("id, code, customer_id, email, original_amount, remaining_balance, source, status, expires_at, created_at")
        .order("created_at", { ascending: false })
        .limit(200),
      supabase.from("booking_payments").select("payment_intent_id").not("payment_intent_id", "is", null).limit(5000),
    ]);

  const reviewOrders = reviewResult.error ? [] : reviewResult.data || [];
  const disputeBookings = disputeBookingsResult.error ? [] : disputeBookingsResult.data || [];
  const disputeHolds = disputeRowsResult.error ? [] : disputeRowsResult.data || [];
  const failedWebhooks = isMissingTable(webhookResult.error) ? [] : webhookResult.data || [];

  let ledgerRows: LedgerRow[] = [];
  let ledgerError: string | null = null;
  if (!ledgerResult.error) {
    ledgerRows = (ledgerResult.data || []) as LedgerRow[];
  } else if (isMissingTable(ledgerResult.error)) {
    // Before the view migration, report from the website ledger only.
    const fallback = await supabase
      .from("booking_payments")
      .select("amount, payment_method, payment_type, status, created_at")
      .order("created_at", { ascending: false })
      .limit(5000);
    ledgerError = fallback.error ? fallback.error.message : null;
    ledgerRows = (fallback.data || []).map((row) => ({
      source_system: "website",
      amount: row.amount,
      tender: row.payment_method,
      entry_type: row.payment_type,
      status: row.status,
      created_at: row.created_at,
    }));
  } else {
    ledgerError = ledgerResult.error.message;
  }

  const credits = creditsResult.error ? [] : creditsResult.data || [];
  const knownIntents = new Set(
    (refsResult.data || [])
      .map((row) => String(row.payment_intent_id || ""))
      .filter((ref) => ref.startsWith("pi_"))
  );

  const byTender = new Map<string, { tender: string; collected: number; refunded: number; net: number }>();
  const byType = new Map<string, { type: string; count: number; net: number }>();
  const byDay = new Map<string, { day: string; collected: number; refunded: number; net: number }>();
  const liveRows = ledgerRows.filter(
    (row) => !["failed", "canceled", "cancelled", "void"].includes(String(row.status || "").toLowerCase())
  );

  for (const row of liveRows) {
    const amount = round2(Number(row.amount || 0));
    const tender = String(row.tender || "unknown");
    const type = String(row.entry_type || "payment");
    const day = String(row.created_at || "").slice(0, 10) || "unknown";
    const tenderEntry = byTender.get(tender) || { tender, collected: 0, refunded: 0, net: 0 };
    const typeEntry = byType.get(type) || { type, count: 0, net: 0 };
    const dayEntry = byDay.get(day) || { day, collected: 0, refunded: 0, net: 0 };

    if (amount >= 0) {
      tenderEntry.collected = round2(tenderEntry.collected + amount);
      dayEntry.collected = round2(dayEntry.collected + amount);
    } else {
      tenderEntry.refunded = round2(tenderEntry.refunded + Math.abs(amount));
      dayEntry.refunded = round2(dayEntry.refunded + Math.abs(amount));
    }
    tenderEntry.net = round2(tenderEntry.collected - tenderEntry.refunded);
    typeEntry.count += 1;
    typeEntry.net = round2(typeEntry.net + amount);
    dayEntry.net = round2(dayEntry.collected - dayEntry.refunded);
    byTender.set(tender, tenderEntry);
    byType.set(type, typeEntry);
    byDay.set(day, dayEntry);
  }

  const storeCreditOutstanding = round2(
    credits
      .filter((credit) => String(credit.status) === "active")
      .reduce((sum, credit) => sum + Number(credit.remaining_balance || 0), 0)
  );

  let stripeReport: {
    available: number | null;
    pending: number | null;
    recentFees: number | null;
    recentRefunds: number | null;
    payouts: Array<{ id: string; amount: number; arrivalDate: number | null; status: string | null }>;
  } = { available: null, pending: null, recentFees: null, recentRefunds: null, payouts: [] };

  const reconciliation: {
    missingFromLedger: Array<{ id: string; amount: number; created: number | null; email: string | null; type: string }>;
    stripeChecked: boolean;
    error: string | null;
  } = { missingFromLedger: [], stripeChecked: false, error: null };

  if (stripe) {
    const blocked = stripeGatewayBlocked();
    if (blocked) {
      reconciliation.error = blocked;
    } else {
      try {
        const [balance, transactions, payouts, intents] = await Promise.all([
          stripe.balance.retrieve(),
          stripe.balanceTransactions.list({ limit: 100 }),
          stripe.payouts.list({ limit: 10 }),
          stripe.paymentIntents.list({ limit: 100 }),
        ]);
        const usd = balance.available.find((entry) => entry.currency === "usd");
        const pending = balance.pending.find((entry) => entry.currency === "usd");
        stripeReport = {
          available: usd ? round2(usd.amount / 100) : 0,
          pending: pending ? round2(pending.amount / 100) : 0,
          recentFees: round2(
            transactions.data.reduce((sum, tx) => sum + Math.abs(tx.fee || 0), 0) / 100
          ),
          recentRefunds: round2(
            transactions.data.reduce(
              (sum, tx) => sum + (tx.type === "refund" ? Math.abs(tx.amount || 0) : 0),
              0
            ) / 100
          ),
          payouts: payouts.data.map((payout) => ({
            id: payout.id,
            amount: round2(payout.amount / 100),
            arrivalDate: payout.arrival_date || null,
            status: payout.status || null,
          })),
        };
        reconciliation.stripeChecked = true;
        for (const intent of intents.data) {
          if (intent.status !== "succeeded") continue;
          const received = Number(intent.amount_received || intent.amount || 0);
          if (!(received > 0)) continue;
          if (knownIntents.has(intent.id)) continue;
          if (intent.metadata?.type === "card_hold") continue;
          const alreadyFlagged = reviewOrders.some(
            (order: { metadata?: Record<string, unknown> | null }) =>
              String(order.metadata?.stripe_payment_id || "") === intent.id
          );
          if (alreadyFlagged) continue;
          reconciliation.missingFromLedger.push({
            id: intent.id,
            amount: round2(received / 100),
            created: intent.created || null,
            email: intent.receipt_email || null,
            type: String(intent.metadata?.type || "unknown"),
          });
        }
      } catch (error) {
        reconciliation.error =
          error instanceof Error ? error.message : "Could not read the Stripe account.";
      }
    }
  } else {
    reconciliation.error = "Stripe is not configured.";
  }

  return {
    report: {
      generatedAt: new Date().toISOString(),
      rowsScanned: liveRows.length,
      totalCollected: round2([...byTender.values()].reduce((sum, row) => sum + row.collected, 0)),
      totalRefunded: round2([...byTender.values()].reduce((sum, row) => sum + row.refunded, 0)),
      net: round2([...byTender.values()].reduce((sum, row) => sum + row.net, 0)),
      byTender: [...byTender.values()].sort((a, b) => b.net - a.net),
      byType: [...byType.values()].sort((a, b) => Math.abs(b.net) - Math.abs(a.net)),
      byDay: [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 31),
      storeCreditOutstanding,
      ledgerError,
    },
    stripeReport,
    reconciliation,
    reviewOrders,
    openDisputes: disputeBookings,
    disputeHolds,
    failedWebhooks,
    storeCredits: credits,
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "job_console.view" });
  if (!auth.ok) return auth.response;

  try {
    const data = await loadPaymentsData();
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Payments report failed:", error);
    return NextResponse.json({ error: "Could not load the payments report." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "job_console.manage" });
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    if (body.action === "record_intent") {
      const paymentIntentId = String(body.paymentIntentId || "").trim();
      if (!paymentIntentId.startsWith("pi_")) {
        return NextResponse.json({ error: "A Stripe PaymentIntent ID is required." }, { status: 400 });
      }
      if (!stripe) {
        return NextResponse.json({ error: "Stripe is not configured." }, { status: 503 });
      }
      const blocked = stripeGatewayBlocked();
      if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });

      const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
      if (intent.status !== "succeeded") {
        return NextResponse.json(
          { error: `That PaymentIntent is ${intent.status}, not succeeded.` },
          { status: 400 }
        );
      }
      const result = await createReviewOrder(
        intent.id,
        Number(intent.amount_received || intent.amount || 0),
        intent.metadata || {},
        intent.receipt_email || undefined,
        "reconciled_manually"
      );
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }
      return NextResponse.json({ ok: true, orderId: result.orderId, alreadyRecorded: result.alreadyRecorded });
    }

    if (body.action === "mark_reviewed") {
      const bookingId = String(body.bookingId || "").trim();
      if (!bookingId) return NextResponse.json({ error: "Booking ID required" }, { status: 400 });
      const { data: booking } = await supabase
        .from("bookings")
        .select("metadata")
        .eq("id", bookingId)
        .maybeSingle();
      if (!booking) return NextResponse.json({ error: "Order not found" }, { status: 404 });
      const metadata = {
        ...((booking.metadata || {}) as Record<string, unknown>),
        needs_review: false,
        reviewed_at: new Date().toISOString(),
        reviewed_by: auth.operator.id,
      };
      const { error } = await supabase.from("bookings").update({ metadata }).eq("id", bookingId);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    console.error("Payments action failed:", error);
    return NextResponse.json({ error: "The payments action failed." }, { status: 500 });
  }
}
