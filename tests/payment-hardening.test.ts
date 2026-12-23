import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { NextRequest } from "next/server";
import { ScratchSupabase, type Row } from "./helpers/scratch-supabase";

/**
 * Coverage for the payment hardening work:
 *  - store-credit balances (issue, spend in parts, restore)
 *  - job-console refunds (pending row first, request idempotency, tender limits,
 *    store-credit refunds)
 *  - webhook refunds (tagged refunds update their own row, dashboard refunds are
 *    recorded once, failures stop counting)
 *  - dispute holds (open, release on a win, keep on a loss)
 *  - the admin payments report and reconciliation
 *
 * The real route handlers run. Only Stripe, the database and side effects are
 * replaced. The database is the in-memory scratch client with the real unique
 * keys (payment intent, refund request, provider refund, stripe payment id).
 */

const env = process.env as Record<string, string | undefined>;
env.NODE_ENV = "development";
delete env.VERCEL_ENV;
env.NEXT_PUBLIC_SITE_URL = "https://mapmobile.test";
env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
env.SUPABASE_SERVICE_ROLE_KEY = "scratch-test-key";
env.BOOKING_ACCESS_SECRET = "booking-test-secret";
env.STRIPE_SECRET_KEY = "sk_test_fake";
env.STRIPE_WEBHOOK_SECRET = "whsec_test";

const SITE = "https://mapmobile.test";
const MANAGER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CUSTOMER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OTHER_CUSTOMER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const db = new ScratchSupabase({
  unique: [
    { table: "booking_payments", column: "payment_intent_id" },
    { table: "booking_payments", column: "refund_request_id" },
    { table: "booking_payments", column: "provider_refund_id" },
    { table: "bookings", column: "stripe_payment_id" },
    { table: "promo_codes", column: "code" },
    { table: "store_credits", column: "code" },
    { table: "store_credits", column: "promo_id" },
    { table: "audits", column: "id" },
  ],
});

const tokens: Record<string, { id: string; email: string }> = {
  "manager-token": { id: MANAGER, email: "manager@mapmobile.test" },
  "customer-token": { id: CUSTOMER, email: "customer@example.test" },
};

const intents = new Map<string, Row>();
const refundCalls: Array<{ params: Row; options?: Row }> = [];
const refundListCalls: Row[] = [];
const refundsByIntent = new Map<string, Row[]>();
const refundsById = new Map<string, Row>();
const audits: Row[] = [];
const pendingRowsSeenByStripe: number[] = [];
let refundCreateMode: "ok" | "pending" | "fail" = "ok";
let refundSeq = 0;
let gatewayBlocked: string | null = null;
let webhookEvent: Row | null = null;

const stripeReportState = {
  available: [{ currency: "usd", amount: 12345 }],
  pending: [{ currency: "usd", amount: 678 }],
  transactions: [
    { type: "charge", amount: 10000, fee: 320 },
    { type: "refund", amount: -3000, fee: 0 },
  ],
  payouts: [{ id: "po_1", amount: 5000, arrival_date: 1735000000, status: "paid" }],
  intents: [] as Row[],
};

const fakeStripe = {
  refunds: {
    list: async (params: Row) => {
      refundListCalls.push(params);
      return { data: refundsByIntent.get(String(params.payment_intent)) || [] };
    },
    create: async (params: Row, options?: Row) => {
      refundCalls.push({ params, options });
      pendingRowsSeenByStripe.push(
        db.rows("booking_payments").filter((row) => row.status === "pending").length
      );
      if (refundCreateMode === "fail") throw new Error("Refund refused by Stripe");
      refundSeq += 1;
      const refund: Row = {
        id: `re_test_${refundSeq}`,
        object: "refund",
        status: refundCreateMode === "pending" ? "pending" : "succeeded",
        amount: params.amount,
        payment_intent: params.payment_intent,
        metadata: params.metadata || {},
      };
      refundsById.set(refund.id, refund);
      const list = refundsByIntent.get(String(params.payment_intent)) || [];
      list.push(refund);
      refundsByIntent.set(String(params.payment_intent), list);
      return refund;
    },
    retrieve: async (id: string) => {
      const refund = refundsById.get(id);
      if (!refund) throw new Error(`No such refund: ${id}`);
      return refund;
    },
  },
  paymentIntents: {
    retrieve: async (id: string) => {
      const intent = intents.get(id);
      if (!intent) throw new Error(`No such payment_intent: ${id}`);
      return intent;
    },
    list: async () => ({ data: stripeReportState.intents }),
  },
  balance: { retrieve: async () => stripeReportState },
  balanceTransactions: { list: async () => ({ data: stripeReportState.transactions }) },
  payouts: { list: async () => ({ data: stripeReportState.payouts }) },
  webhooks: {
    constructEventAsync: async () => {
      if (!webhookEvent) throw new Error("Webhook signature verification failed");
      return webhookEvent;
    },
  },
};

mock.module("@/lib/stripe", () => ({
  stripe: fakeStripe,
  stripeGatewayBlocked: () => gatewayBlocked,
  stripeMode: () => "test",
}));
mock.module("@/lib/supabase-admin", () => ({ supabaseAdmin: db }));
mock.module("@supabase/supabase-js", () => ({ createClient: () => db }));
mock.module("@/lib/job-audit", () => ({
  writeJobConsoleAudit: async (bookingId: string, actor: Row, entry: Row) => {
    audits.push({ entity_id: bookingId, performed_by: actor.id, ...entry });
    return true;
  },
}));
const { POST: jobConsolePost } = await import("../src/app/api/admin/job-console/route");
const { POST: webhookPost } = await import("../src/app/api/webhook/stripe/route");
const { GET: paymentsGet, POST: paymentsPost } = await import(
  "../src/app/api/admin/payments/route"
);
const { issueStoreCredit, consumeStoreCredit, restoreStoreCredit, storeCreditBalance } =
  await import("../src/lib/store-credit");
const { resolvePromo } = await import("../src/lib/promo");
const { recordStoreCreditTender } = await import("../src/lib/payment-settlement");

// The scratch client implements the query slice these helpers use.
const creditDb = db as unknown as Parameters<typeof issueStoreCredit>[0];

/* ------------------------------------------------------------------ helpers */

function jsonRequest(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): NextRequest {
  const headers = new Headers({ "content-type": "application/json", origin: SITE });
  if (options.token) headers.set("authorization", `Bearer ${options.token}`);
  return new Request(`${SITE}${path}`, {
    method: options.method || "POST",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  }) as unknown as NextRequest;
}

function consolePost(token: string | null, body: Row) {
  return jobConsolePost(
    jsonRequest("/api/admin/job-console", { token: token || undefined, body })
  );
}

function seedBooking(overrides: Row = {}): Row {
  const booking: Row = {
    id: crypto.randomUUID(),
    user_id: null,
    customer_email: "customer@example.test",
    customer_legal_name: "Casey Customer",
    customer_number: "C-261223-000001",
    booking_date: "2026-12-28",
    scheduled_time: "10:00 AM - 12:00 PM",
    status: "confirmed",
    payment_status: "partial",
    payment_method: "card",
    total_amount: 100,
    paid_amount: 0,
    metadata: { appointment_confirmation_sent_at: "2026-12-01T00:00:00.000Z" },
    ...overrides,
  };
  db.seed("bookings", [booking]);
  return booking;
}

function seedLedger(bookingId: string, rows: Row[]) {
  db.seed(
    "booking_payments",
    rows.map((row) => ({
      id: crypto.randomUUID(),
      booking_id: bookingId,
      amount: 0,
      payment_intent_id: null,
      payment_method: "card",
      payment_type: "full",
      status: "succeeded",
      notes: null,
      created_at: "2026-12-20T10:00:00.000Z",
      ...row,
    }))
  );
}

function ledgerRows(bookingId: string) {
  return db.rows("booking_payments").filter((row) => row.booking_id === bookingId);
}

const promoSeq = { n: 0 };

function seedCredit(options: {
  balance?: number;
  original?: number;
  status?: string;
  customerId?: string | null;
  email?: string | null;
  expiresAt?: string | null;
  code?: string;
} = {}) {
  promoSeq.n += 1;
  const promoId = `00000000-0000-4000-8000-${String(promoSeq.n).padStart(12, "0")}`;
  const code = options.code || `CREDIT-${String(promoSeq.n).padStart(4, "0")}`;
  const original = options.original ?? options.balance ?? 30;
  const balance = options.balance ?? original;
  db.seed("promo_codes", [
    {
      id: promoId,
      code,
      kind: "fixed",
      value: original,
      min_subtotal: 0,
      starts_at: "2026-01-01T00:00:00.000Z",
      ends_at: options.expiresAt ?? new Date(Date.now() + 86400000 * 365).toISOString(),
      max_redemptions: 1,
      per_customer_limit: 1,
      active: true,
      customer_id: options.customerId ?? null,
      email: options.email ?? null,
      source: "store_credit",
      note: "Store credit",
    },
  ]);
  db.seed("store_credits", [
    {
      id: crypto.randomUUID(),
      promo_id: promoId,
      code,
      customer_id: options.customerId ?? null,
      email: options.email ?? null,
      original_amount: original,
      remaining_balance: balance,
      source: "store_credit",
      status: options.status || (balance > 0 ? "active" : "used"),
      expires_at: options.expiresAt ?? new Date(Date.now() + 86400000 * 365).toISOString(),
      note: "Store credit",
      created_at: "2026-12-20T10:00:00.000Z",
    },
  ]);
  return { promoId, code };
}

function stripeEvent(type: string, object: Row, livemode = false): Row {
  return {
    id: `evt_${crypto.randomUUID().slice(0, 8)}`,
    type,
    livemode,
    data: { object },
  };
}

async function deliverStripeEvent(type: string, object: Row): Promise<Response> {
  webhookEvent = stripeEvent(type, object);
  const req = jsonRequest("/api/webhook/stripe", { body: {} });
  req.headers.set("stripe-signature", "sig_test");
  return webhookPost(req);
}

function seedRefund(options: {
  bookingId: string;
  requestId: string;
  amount: number;
  status?: string;
  providerRefundId?: string | null;
  paymentMethod?: string;
}) {
  const row: Row = {
    id: crypto.randomUUID(),
    booking_id: options.bookingId,
    amount: -options.amount,
    payment_intent_id: `refund-request-${options.requestId}`,
    refund_request_id: options.requestId,
    payment_method: options.paymentMethod || "card",
    payment_type: "refund",
    status: options.status || "pending",
    provider_refund_id: options.providerRefundId ?? null,
    notes: `request ${options.requestId}`,
    created_at: "2026-12-21T10:00:00.000Z",
  };
  db.seed("booking_payments", [row]);
  return row;
}

beforeEach(() => {
  db.reset();
  intents.clear();
  refundCalls.length = 0;
  refundListCalls.length = 0;
  refundsByIntent.clear();
  refundsById.clear();
  audits.length = 0;
  pendingRowsSeenByStripe.length = 0;
  refundCreateMode = "ok";
  refundSeq = 0;
  gatewayBlocked = null;
  webhookEvent = null;
  stripeReportState.intents = [];

  db.auth.getUser = async (token: string) => {
    const user = tokens[token];
    return user
      ? { data: { user }, error: null }
      : { data: { user: null }, error: new Error("no session") };
  };

  db.seed("profiles", [
    {
      id: MANAGER,
      role: "manager",
      full_name: "Mona Manager",
      email: "manager@mapmobile.test",
      map_id: "M1",
    },
    {
      id: CUSTOMER,
      role: "customer",
      full_name: "Casey Customer",
      email: "customer@example.test",
      customer_number: "C-261223-000001",
    },
  ]);
});

/* ----------------------------------------------------------- store credit */

describe("store credit balances", () => {
  test("a credit is issued, spent in parts and used up", async () => {
    const issued = await issueStoreCredit(creditDb, {
      value: 50,
      source: "store_credit",
      customerId: CUSTOMER,
      email: "customer@example.test",
      note: "Return credit",
    });

    expect(issued.error).toBeUndefined();
    expect(issued.creditId).toBeTruthy();
    expect(issued.promoId).toBeTruthy();
    expect(issued.code.startsWith("CREDIT-")).toBe(true);
    expect(await storeCreditBalance(creditDb, String(issued.promoId))).toBe(50);

    const first = await consumeStoreCredit(creditDb, String(issued.promoId), 20);
    expect(first).toEqual({ ok: true, remaining: 30 });
    expect(await storeCreditBalance(creditDb, String(issued.promoId))).toBe(30);

    const tooMuch = await consumeStoreCredit(creditDb, String(issued.promoId), 31);
    expect(tooMuch.ok).toBe(false);
    expect(tooMuch.remaining).toBe(30);

    const second = await consumeStoreCredit(creditDb, String(issued.promoId), 30);
    expect(second).toEqual({ ok: true, remaining: 0 });
    expect(await storeCreditBalance(creditDb, String(issued.promoId))).toBeNull();

    const credit = db.rows("store_credits").find((row) => row.promo_id === issued.promoId);
    expect(credit?.status).toBe("used");
    expect(credit?.remaining_balance).toBe(0);
  });

  test("one balance credit can pay two different bookings", async () => {
    const issued = await issueStoreCredit(creditDb, { value: 50, source: "store_credit" });
    const firstBooking = seedBooking({ total_amount: 100, paid_amount: 0 });
    const secondBooking = seedBooking({ total_amount: 100, paid_amount: 0 });

    const first = await recordStoreCreditTender({
      bookingId: firstBooking.id,
      creditId: String(issued.promoId),
      code: issued.code,
      amount: 30,
    });
    const second = await recordStoreCreditTender({
      bookingId: secondBooking.id,
      creditId: String(issued.promoId),
      code: issued.code,
      amount: 20,
    });

    expect(first).toEqual({ ok: true, alreadyRecorded: false });
    expect(second).toEqual({ ok: true, alreadyRecorded: false });
    const rows = db.rows("booking_payments").filter((row) => row.payment_method === "store_credit");
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.booking_id).sort()).toEqual([firstBooking.id, secondBooking.id].sort());
    expect(await storeCreditBalance(creditDb, String(issued.promoId))).toBeNull();
  });

  test("restoring a credit puts money back and makes a used credit active again", async () => {
    const issued = await issueStoreCredit(creditDb, { value: 25 });
    await consumeStoreCredit(creditDb, String(issued.promoId), 25);

    const restored = await restoreStoreCredit(creditDb, String(issued.promoId), 15);
    expect(restored).toBe(true);
    expect(await storeCreditBalance(creditDb, String(issued.promoId))).toBe(15);

    const credit = db.rows("store_credits").find((row) => row.promo_id === issued.promoId);
    expect(credit?.status).toBe("active");
  });

  test("an expired credit cannot be restored", async () => {
    const { promoId } = seedCredit({
      balance: 0,
      original: 20,
      status: "used",
      expiresAt: "2020-01-01T00:00:00.000Z",
    });

    const restored = await restoreStoreCredit(creditDb, promoId, 20);
    expect(restored).toBe(false);
    expect(await storeCreditBalance(creditDb, promoId)).toBeNull();
  });

  test("resolvePromo uses the real remaining balance for a stored-value code", async () => {
    const { promoId, code } = seedCredit({ balance: 18, original: 50 });

    const partial = await resolvePromo(creditDb, code, { productSubtotal: 40 });
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.discount).toBe(18);
      expect(partial.promo.value).toBe(18);
      expect(partial.promo.remaining_balance).toBe(18);
    }

    const largerThanOrder = await resolvePromo(creditDb, code, { productSubtotal: 10 });
    expect(largerThanOrder.ok).toBe(true);
    if (largerThanOrder.ok) expect(largerThanOrder.discount).toBe(10);
    expect(await storeCreditBalance(creditDb, promoId)).toBe(18);
  });

  test("resolvePromo refuses a used-up credit code", async () => {
    const { code } = seedCredit({ balance: 0, original: 30, status: "used" });

    const result = await resolvePromo(creditDb, code, { productSubtotal: 40 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("no balance left");
  });
});

/* --------------------------------------------------- manual store credit */

describe("POST /api/admin/job-console manual store-credit payment", () => {
  test("takes the amount from the balance and records a store-credit ledger row", async () => {
    const booking = seedBooking({ user_id: CUSTOMER, paid_amount: 0 });
    const { promoId, code } = seedCredit({ balance: 30 });

    const response = await consolePost("manager-token", {
      action: "manual_payment",
      bookingId: booking.id,
      amount: 12,
      method: "store_credit",
      creditCode: code,
    });

    expect(response.status).toBe(200);
    expect((await response.json()).balance).toEqual({ paid: 12, total: 100, paymentStatus: "partial" });

    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amount: 12,
      payment_method: "store_credit",
      payment_type: "store_credit",
      credit_id: promoId,
      status: "succeeded",
    });
    expect(await storeCreditBalance(creditDb, promoId)).toBe(18);
  });

  test("refuses an amount larger than the credit balance and writes nothing", async () => {
    const booking = seedBooking({ user_id: CUSTOMER, paid_amount: 0 });
    const { promoId, code } = seedCredit({ balance: 5 });

    const response = await consolePost("manager-token", {
      action: "manual_payment",
      bookingId: booking.id,
      amount: 10,
      method: "store_credit",
      creditCode: code,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("does not have $10.00 available");
    expect(ledgerRows(booking.id)).toHaveLength(0);
    expect(await storeCreditBalance(creditDb, promoId)).toBe(5);
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(0);
  });

  test("refuses a credit that belongs to another customer", async () => {
    const booking = seedBooking({ user_id: CUSTOMER, paid_amount: 0 });
    const { code } = seedCredit({ balance: 30, customerId: OTHER_CUSTOMER });

    const response = await consolePost("manager-token", {
      action: "manual_payment",
      bookingId: booking.id,
      amount: 10,
      method: "store_credit",
      creditCode: code,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("belongs to a different customer");
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });
});

/* ----------------------------------------------------- job console refunds */

describe("POST /api/admin/job-console card refunds", () => {
  function cardJob() {
    const booking = seedBooking({ total_amount: 100, paid_amount: 40 });
    seedLedger(booking.id, [
      { amount: 40, payment_intent_id: "pi_card_job_1", payment_method: "card", payment_type: "full" },
      { amount: 10, payment_intent_id: "cash-leg-1", payment_method: "cash", payment_type: "split_cash" },
    ]);
    return booking;
  }

  test("writes a pending row before calling Stripe, then updates the same row", async () => {
    const booking = cardJob();

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 25,
      tender: "card",
      reason: "Damaged item",
      requestId: "req-card-0001",
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      ok: true,
      requestId: "req-card-0001",
      tender: "card",
      refundedViaStripe: true,
      refundStatus: "succeeded",
    });

    // The ledger row existed with status pending when Stripe was called.
    expect(pendingRowsSeenByStripe).toEqual([1]);
    expect(refundCalls).toHaveLength(1);
    expect(refundCalls[0].params).toMatchObject({
      payment_intent: "pi_card_job_1",
      amount: 2500,
      metadata: {
        source: "job_console_refund",
        booking_id: booking.id,
        refund_request_id: "req-card-0001",
        issued_by: "manager@mapmobile.test",
        reason: "Damaged item",
      },
    });
    expect(refundCalls[0].options?.idempotencyKey).toBe(`job-refund-${booking.id}-req-card-0001`);

    const refunds = ledgerRows(booking.id).filter((row) => Number(row.amount) < 0);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amount: -25,
      payment_intent_id: "refund-request-req-card-0001",
      refund_request_id: "req-card-0001",
      provider_refund_id: "re_test_1",
      payment_method: "card",
      payment_type: "refund",
      status: "succeeded",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 25,
      payment_status: "partial",
    });
    expect(audits.filter((entry) => entry.action === "Refund")).toHaveLength(1);
  });

  test("a retry with the same request id never sends a second refund", async () => {
    const booking = cardJob();

    const first = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 25,
      tender: "card",
      requestId: "req-retry-0001",
    });
    const second = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 25,
      tender: "card",
      requestId: "req-retry-0001",
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const body = await second.json();
    expect(body.alreadyRecorded).toBe(true);
    expect(body.refundedViaStripe).toBe(true);
    expect(refundCalls).toHaveLength(1);
    expect(ledgerRows(booking.id).filter((row) => Number(row.amount) < 0)).toHaveLength(1);
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(25);
  });

  test("recovers a pending request that never got a Stripe refund id", async () => {
    const booking = cardJob();
    seedRefund({ bookingId: booking.id, requestId: "req-stuck-0001", amount: 10, status: "pending" });

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 10,
      tender: "card",
      reason: "Retry after timeout",
      requestId: "req-stuck-0001",
    });

    expect(response.status).toBe(200);
    expect((await response.json()).refundStatus).toBe("succeeded");
    expect(refundCalls).toHaveLength(1);
    expect(refundCalls[0].options?.idempotencyKey).toBe(`job-refund-${booking.id}-req-stuck-0001`);

    const refunds = ledgerRows(booking.id).filter((row) => Number(row.amount) < 0);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amount: -10,
      status: "succeeded",
      provider_refund_id: "re_test_1",
    });
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(40);
  });

  test("a Stripe refusal marks the pending row failed and keeps the balance", async () => {
    const booking = cardJob();
    refundCreateMode = "fail";

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 10,
      tender: "card",
      requestId: "req-fail-0001",
    });

    expect(response.status).toBe(402);
    expect((await response.json()).error).toContain("Stripe refused the refund");
    const refunds = ledgerRows(booking.id).filter((row) => Number(row.amount) < 0);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amount: -10,
      status: "failed",
      refund_request_id: "req-fail-0001",
    });
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(50);

    const retry = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 10,
      tender: "card",
      requestId: "req-fail-0001",
    });
    expect(retry.status).toBe(400);
    expect((await retry.json()).error).toContain("failed");
    expect(refundCalls).toHaveLength(1);
  });

  test("a pending Stripe refund stays pending until the webhook confirms it", async () => {
    const booking = cardJob();
    refundCreateMode = "pending";

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 15,
      tender: "card",
      requestId: "req-pending-0001",
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.refundStatus).toBe("pending");
    expect(body.refundedViaStripe).toBe(false);

    const refund = ledgerRows(booking.id).find((row) => Number(row.amount) < 0);
    expect(refund).toMatchObject({ status: "pending", provider_refund_id: "re_test_1" });
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(50);

    // The pending retry asks Stripe for the current status.
    const refundRecord = refundsById.get("re_test_1")!;
    refundRecord.status = "succeeded";
    const retry = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 15,
      tender: "card",
      requestId: "req-pending-0001",
    });
    expect(retry.status).toBe(200);
    expect((await retry.json()).refundStatus).toBe("succeeded");
    expect(refundCalls).toHaveLength(1);
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(35);
  });
});

describe("POST /api/admin/job-console cash, check and other tender limits", () => {
  function mixedJob() {
    const booking = seedBooking({ total_amount: 100, paid_amount: 80 });
    seedLedger(booking.id, [
      { amount: 50, payment_intent_id: "pi_mixed_card", payment_method: "card", payment_type: "full" },
      { amount: 10, payment_intent_id: "cash-1", payment_method: "cash", payment_type: "manual" },
      { amount: 15, payment_intent_id: "check-1", payment_method: "check", payment_type: "manual" },
      { amount: 5, payment_intent_id: "other-1", payment_method: "other", payment_type: "manual" },
    ]);
    return booking;
  }

  test("a check refund is capped by the check money, not the card money", async () => {
    const booking = mixedJob();

    const tooMuch = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 20,
      tender: "check",
    });
    expect(tooMuch.status).toBe(400);
    expect((await tooMuch.json()).error).toContain("Only $15.00 of this job was taken in check");

    const ok = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 15,
      tender: "check",
    });
    expect(ok.status).toBe(200);
    const refund = ledgerRows(booking.id).find((row) => Number(row.amount) < 0);
    expect(refund).toMatchObject({ amount: -15, payment_method: "check", payment_type: "refund" });
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(65);

    const empty = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 1,
      tender: "check",
    });
    expect(empty.status).toBe(400);
    expect(refundCalls).toHaveLength(0);
  });

  test("earlier cash refunds lower what is left to refund in cash", async () => {
    const booking = mixedJob();

    const first = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 7,
      tender: "cash",
    });
    expect(first.status).toBe(200);

    const second = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 4,
      tender: "cash",
    });
    expect(second.status).toBe(400);
    expect((await second.json()).error).toContain("Only $3.00 of this job was taken in cash");
  });

  test("auto refund falls back to a counter tender when the card was already refunded", async () => {
    const booking = mixedJob();
    refundsByIntent.set("pi_mixed_card", [
      {
        id: "re_old_card",
        status: "succeeded",
        amount: 5000,
        payment_intent: "pi_mixed_card",
        metadata: {},
      },
    ]);

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 15,
      tender: "auto",
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.tender).toBe("check");
    expect(body.refundedViaStripe).toBe(false);
    expect(refundCalls).toHaveLength(0);
    const refund = ledgerRows(booking.id).find((row) => Number(row.amount) < 0);
    expect(refund).toMatchObject({ amount: -15, payment_method: "check" });
  });

  test("arrival and restocking fees are not refundable order money", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 30 });
    seedLedger(booking.id, [
      { amount: 30, payment_intent_id: "pi_fee_card", payment_method: "card", payment_type: "deposit" },
      { amount: 10, payment_intent_id: "pi_fee_card:arrival-fee", payment_method: "card", payment_type: "arrival_fee" },
      { amount: 20, payment_intent_id: "pi_restock", payment_method: "card", payment_type: "restocking_fee" },
    ]);

    const tooMuch = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 31,
      tender: "auto",
    });
    expect(tooMuch.status).toBe(400);
    expect((await tooMuch.json()).error).toContain("Refund cannot exceed the $30.00 refundable");

    const ok = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 30,
      tender: "auto",
    });
    expect(ok.status).toBe(200);
    expect((await ok.json()).tender).toBe("card");
    expect(refundCalls[0].params.payment_intent).toBe("pi_fee_card");
    expect(refundListCalls).toEqual([{ payment_intent: "pi_fee_card", limit: 100 }]);
  });
});

describe("POST /api/admin/job-console store-credit refunds", () => {
  test("restores the credit the customer used", async () => {
    const booking = seedBooking({ user_id: CUSTOMER, total_amount: 100, paid_amount: 30 });
    const { promoId, code } = seedCredit({ balance: 0, original: 30, status: "used", customerId: CUSTOMER });
    seedLedger(booking.id, [
      {
        amount: 30,
        payment_intent_id: `store-credit-apply-${promoId}`,
        payment_method: "store_credit",
        payment_type: "store_credit",
        credit_id: promoId,
      },
    ]);

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 30,
      tender: "store_credit",
      reason: "Goodwill",
      requestId: "req-credit-0001",
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.code).toBe(code);
    expect(body.tender).toBe("store_credit");
    expect(await storeCreditBalance(creditDb, promoId)).toBe(30);

    const refund = ledgerRows(booking.id).find((row) => Number(row.amount) < 0);
    expect(refund).toMatchObject({
      amount: -30,
      payment_method: "store_credit",
      payment_type: "refund",
      status: "succeeded",
      credit_id: promoId,
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 0,
      payment_status: "unpaid",
    });
  });

  test("issues a new credit code when the original credit cannot be restored", async () => {
    const booking = seedBooking({ user_id: CUSTOMER, total_amount: 100, paid_amount: 30 });
    const old = seedCredit({
      balance: 0,
      original: 30,
      status: "used",
      customerId: CUSTOMER,
      expiresAt: "2020-01-01T00:00:00.000Z",
      code: "CREDIT-OLD001",
    });
    seedLedger(booking.id, [
      {
        amount: 30,
        payment_intent_id: `store-credit-apply-${old.promoId}`,
        payment_method: "store_credit",
        payment_type: "store_credit",
        credit_id: old.promoId,
      },
    ]);

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 30,
      tender: "store_credit",
      reason: "Refund as credit",
      requestId: "req-credit-0002",
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.code).toBeTruthy();
    expect(body.code).not.toBe("CREDIT-OLD001");

    const credits = db.rows("store_credits");
    expect(credits).toHaveLength(2);
    const issued = credits.find((row) => row.code === body.code);
    expect(issued).toMatchObject({
      original_amount: 30,
      remaining_balance: 30,
      status: "active",
      customer_id: CUSTOMER,
    });

    const refund = ledgerRows(booking.id).find((row) => Number(row.amount) < 0);
    expect(refund).toMatchObject({
      amount: -30,
      payment_method: "store_credit",
      credit_id: issued?.promo_id,
      status: "succeeded",
    });
  });
});

/* -------------------------------------------------------- webhook refunds */

describe("POST /api/webhook/stripe refunds", () => {
  test("a tagged job-console refund updates its pending row instead of adding another", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 30 });
    seedLedger(booking.id, [
      { amount: 30, payment_intent_id: "pi_wb_card", payment_method: "card", payment_type: "full" },
    ]);
    seedRefund({ bookingId: booking.id, requestId: "req-wb-0001", amount: 10, status: "pending" });

    const refund = {
      id: "re_wb_1",
      object: "refund",
      status: "succeeded",
      amount: 1000,
      payment_intent: "pi_wb_card",
      metadata: {
        source: "job_console_refund",
        booking_id: booking.id,
        refund_request_id: "req-wb-0001",
      },
    };

    const first = await deliverStripeEvent("refund.created", refund);
    const second = await deliverStripeEvent("refund.created", refund);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(2);
    const refundRow = rows.find((row) => Number(row.amount) < 0);
    expect(refundRow).toMatchObject({
      amount: -10,
      payment_intent_id: "refund-request-req-wb-0001",
      refund_request_id: "req-wb-0001",
      provider_refund_id: "re_wb_1",
      status: "succeeded",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 20,
      payment_status: "partial",
    });

    const logged = db.rows("stripe_webhook_events");
    expect(logged.length).toBeGreaterThanOrEqual(1);
    expect(logged.every((row) => row.status === "ok")).toBe(true);
  });

  test("a failed refund stops counting and is audited", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 30 });
    seedLedger(booking.id, [
      { amount: 30, payment_intent_id: "pi_wb_fail", payment_method: "card", payment_type: "full" },
    ]);
    seedRefund({
      bookingId: booking.id,
      requestId: "req-wb-0002",
      amount: 10,
      status: "pending",
      providerRefundId: "re_wb_fail",
    });

    const response = await deliverStripeEvent("refund.failed", {
      id: "re_wb_fail",
      object: "refund",
      status: "failed",
      amount: 1000,
      payment_intent: "pi_wb_fail",
      metadata: { source: "job_console_refund", refund_request_id: "req-wb-0002" },
    });

    expect(response.status).toBe(200);
    const refundRow = ledgerRows(booking.id).find((row) => Number(row.amount) < 0);
    expect(refundRow).toMatchObject({ status: "failed", provider_refund_id: "re_wb_fail" });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 30,
      payment_status: "partial",
    });
    expect(db.rows("audits").filter((row) => row.action === "REFUND_FAILED")).toHaveLength(1);
  });

  test("a refund made in Stripe is recorded once on the booking", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 40 });
    seedLedger(booking.id, [
      { amount: 40, payment_intent_id: "pi_dash_1", payment_method: "card", payment_type: "full" },
    ]);
    refundsByIntent.set("pi_dash_1", [
      {
        id: "re_dash_1",
        status: "succeeded",
        amount: 1500,
        payment_intent: "pi_dash_1",
        metadata: {},
      },
    ]);

    const charge = {
      id: "ch_dash_1",
      object: "charge",
      payment_intent: "pi_dash_1",
      amount: 4000,
      refunded: true,
      refunds: { data: [] },
    };

    const first = await deliverStripeEvent("charge.refunded", charge);
    const second = await deliverStripeEvent("charge.refunded", charge);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const refunds = ledgerRows(booking.id).filter((row) => Number(row.amount) < 0);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amount: -15,
      payment_intent_id: "stripe-refund-re_dash_1",
      provider_refund_id: "re_dash_1",
      payment_method: "card",
      payment_type: "refund",
      status: "succeeded",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 25,
      payment_status: "partial",
    });
  });

  test("a tagged app refund without its ledger row is not recorded again", async () => {
    const response = await deliverStripeEvent("refund.created", {
      id: "re_other_1",
      object: "refund",
      status: "succeeded",
      amount: 1200,
      payment_intent: "pi_unknown",
      metadata: { source: "job_console_refund", refund_request_id: "req-not-found" },
    });

    expect(response.status).toBe(200);
    expect(db.rows("booking_payments")).toHaveLength(0);
  });
});

/* -------------------------------------------------------------- disputes */

describe("POST /api/webhook/stripe disputes", () => {
  function disputedJob() {
    const booking = seedBooking({
      total_amount: 100,
      paid_amount: 100,
      payment_status: "paid",
      status: "confirmed",
    });
    seedLedger(booking.id, [
      { amount: 100, payment_intent_id: "pi_dispute_1", payment_method: "card", payment_type: "full" },
    ]);
    return booking;
  }

  test("an opened dispute holds the money once and flags the order", async () => {
    const booking = disputedJob();
    const dispute = {
      id: "dp_1",
      object: "dispute",
      payment_intent: "pi_dispute_1",
      amount: 10000,
      reason: "fraudulent",
      status: "needs_response",
    };

    const first = await deliverStripeEvent("charge.dispute.created", dispute);
    expect(first.status).toBe(200);
    const openedAt = db.row("bookings", booking.id)?.metadata.dispute_opened_at;
    expect(typeof openedAt).toBe("string");

    const second = await deliverStripeEvent("charge.dispute.created", dispute);
    expect(second.status).toBe(200);

    const holds = ledgerRows(booking.id).filter((row) => row.payment_type === "dispute");
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({
      amount: -100,
      payment_intent_id: "dispute-dp_1",
      payment_method: "card",
      status: "succeeded",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 0,
      payment_status: "unpaid",
    });
    expect(db.row("bookings", booking.id)?.metadata).toMatchObject({
      dispute_open: true,
      dispute_id: "dp_1",
      dispute_status: "needs_response",
      dispute_amount: 100,
    });
    expect(db.row("bookings", booking.id)?.metadata.dispute_opened_at).toBe(openedAt);

    const audits = db.rows("audits").filter((row) => row.action === "DISPUTE_OPENED");
    expect(audits).toHaveLength(1);
  });

  test("a won dispute releases the hold and restores the balance", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 0, payment_status: "unpaid" });
    seedLedger(booking.id, [
      { amount: 100, payment_intent_id: "pi_dispute_2", payment_method: "card", payment_type: "full" },
      {
        amount: -100,
        payment_intent_id: "dispute-dp_2",
        payment_method: "card",
        payment_type: "dispute",
        status: "succeeded",
      },
    ]);
    await db
      .from("bookings")
      .update({
        metadata: {
          ...(db.row("bookings", booking.id)?.metadata || {}),
          dispute_open: true,
          dispute_id: "dp_2",
          dispute_status: "needs_response",
          dispute_amount: 100,
          dispute_opened_at: "2026-12-20T10:00:00.000Z",
        },
      })
      .eq("id", booking.id);

    const closed = {
      id: "dp_2",
      object: "dispute",
      payment_intent: "pi_dispute_2",
      amount: 10000,
      status: "won",
    };

    const first = await deliverStripeEvent("charge.dispute.closed", closed);
    expect(first.status).toBe(200);
    const closedAt = db.row("bookings", booking.id)?.metadata.dispute_closed_at;
    expect(typeof closedAt).toBe("string");

    const second = await deliverStripeEvent("charge.dispute.closed", closed);
    expect(second.status).toBe(200);

    const hold = ledgerRows(booking.id).find((row) => row.payment_type === "dispute");
    expect(hold?.status).toBe("failed");
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 100,
      payment_status: "paid",
    });
    expect(db.row("bookings", booking.id)?.metadata).toMatchObject({
      dispute_open: false,
      dispute_status: "won",
      dispute_outcome: "won",
    });
    expect(db.row("bookings", booking.id)?.metadata.dispute_closed_at).toBe(closedAt);

    const audits = db.rows("audits").filter((row) => row.action === "DISPUTE_CLOSED");
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toMatchObject({ outcome: "won", released: true });
  });

  test("a lost dispute keeps the hold and the lower balance", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 0, payment_status: "unpaid" });
    seedLedger(booking.id, [
      { amount: 100, payment_intent_id: "pi_dispute_3", payment_method: "card", payment_type: "full" },
      {
        amount: -100,
        payment_intent_id: "dispute-dp_3",
        payment_method: "card",
        payment_type: "dispute",
        status: "succeeded",
      },
    ]);

    const closed = {
      id: "dp_3",
      object: "dispute",
      payment_intent: "pi_dispute_3",
      amount: 10000,
      status: "lost",
    };

    const first = await deliverStripeEvent("charge.dispute.closed", closed);
    const second = await deliverStripeEvent("charge.dispute.closed", closed);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const hold = ledgerRows(booking.id).find((row) => row.payment_type === "dispute");
    expect(hold?.status).toBe("succeeded");
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 0,
      payment_status: "unpaid",
    });
    const stored = db.row("bookings", booking.id)!;
    expect(stored.metadata).toMatchObject({
      dispute_open: false,
      dispute_status: "lost",
      dispute_outcome: "lost",
    });

    const audits = db.rows("audits").filter((row) => row.action === "DISPUTE_CLOSED");
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toMatchObject({ outcome: "lost", released: false });
  });
});

/* ------------------------------------------------------ admin payments page */

describe("/api/admin/payments report and review actions", () => {
  let reviewId = "";
  let disputeBookingId = "";

  beforeEach(() => {
    reviewId = crypto.randomUUID();
    disputeBookingId = crypto.randomUUID();

    db.seed("money_ledger", [
      {
        source_system: "website",
        ledger_id: "l_sale",
        order_ref: "b_sale",
        customer_name: "Casey Customer",
        amount: 100,
        tender: "card",
        entry_type: "full",
        status: "succeeded",
        reference: "pi_known",
        description: null,
        created_at: "2026-12-20T10:00:00.000Z",
      },
      {
        source_system: "website",
        ledger_id: "l_refund",
        order_ref: "b_sale",
        customer_name: "Casey Customer",
        amount: -30,
        tender: "card",
        entry_type: "refund",
        status: "succeeded",
        reference: "stripe-refund-re_x",
        description: "Refund",
        created_at: "2026-12-21T10:00:00.000Z",
      },
      {
        source_system: "website",
        ledger_id: "l_cash",
        order_ref: "b_cash",
        customer_name: "Cash Customer",
        amount: 40,
        tender: "cash",
        entry_type: "manual",
        status: "succeeded",
        reference: "manual-1",
        description: null,
        created_at: "2026-12-21T11:00:00.000Z",
      },
      {
        source_system: "website",
        ledger_id: "l_credit",
        order_ref: "b_credit",
        customer_name: "Credit Customer",
        amount: 15,
        tender: "store_credit",
        entry_type: "store_credit",
        status: "succeeded",
        reference: "store-credit-apply-1",
        description: null,
        created_at: "2026-12-21T12:00:00.000Z",
      },
      {
        source_system: "erp_sales",
        ledger_id: "erp_sale:1",
        order_ref: "INV-1",
        customer_name: "Walk In",
        amount: 50,
        tender: "cash",
        entry_type: "sale",
        status: "posted",
        reference: "INV-1",
        description: "ERP invoice INV-1",
        created_at: "2026-12-22T10:00:00.000Z",
      },
      {
        source_system: "website",
        ledger_id: "l_failed",
        order_ref: "b_failed",
        customer_name: "Failed Row",
        amount: 999,
        tender: "card",
        entry_type: "full",
        status: "failed",
        reference: "pi_failed_row",
        description: null,
        created_at: "2026-12-22T11:00:00.000Z",
      },
    ]);

    db.seed("store_credits", [
      {
        id: crypto.randomUUID(),
        promo_id: "p_credit_1",
        code: "CREDIT-AAA111",
        customer_id: null,
        email: "a@example.test",
        original_amount: 20,
        remaining_balance: 12,
        source: "store_credit",
        status: "active",
        expires_at: null,
        created_at: "2026-12-20T10:00:00.000Z",
      },
      {
        id: crypto.randomUUID(),
        promo_id: "p_credit_2",
        code: "CREDIT-BBB222",
        customer_id: null,
        email: "b@example.test",
        original_amount: 50,
        remaining_balance: 50,
        source: "store_credit",
        status: "used",
        expires_at: null,
        created_at: "2026-12-19T10:00:00.000Z",
      },
    ]);

    db.seed("bookings", [
      {
        id: reviewId,
        customer_legal_name: "Mystery Guest",
        customer_email: "mystery@example.test",
        total_amount: 42,
        paid_amount: 42,
        payment_status: "paid",
        status: "pending",
        created_at: "2026-12-21T09:00:00.000Z",
        metadata: {
          needs_review: true,
          stripe_payment_id: "pi_review_1",
          review_reason: "unknown_payment_type",
        },
      },
      {
        id: disputeBookingId,
        customer_legal_name: "Disputed Customer",
        customer_email: "dispute@example.test",
        total_amount: 100,
        paid_amount: 75,
        payment_status: "partial",
        status: "confirmed",
        created_at: "2026-12-20T09:00:00.000Z",
        metadata: {
          dispute_open: true,
          dispute_id: "dp_9",
          dispute_status: "needs_response",
          dispute_amount: 25,
        },
      },
    ]);

    db.seed("booking_payments", [
      {
        id: crypto.randomUUID(),
        booking_id: disputeBookingId,
        amount: -25,
        payment_intent_id: "dispute-dp_9",
        payment_method: "card",
        payment_type: "dispute",
        status: "succeeded",
        notes: "Dispute dp_9 opened (fraudulent)",
        created_at: "2026-12-22T10:00:00.000Z",
      },
      {
        id: crypto.randomUUID(),
        booking_id: disputeBookingId,
        amount: 100,
        payment_intent_id: "pi_known",
        payment_method: "card",
        payment_type: "full",
        status: "succeeded",
        notes: null,
        created_at: "2026-12-20T10:00:00.000Z",
      },
    ]);

    db.seed("stripe_webhook_events", [
      {
        event_id: "evt_bad_1",
        event_type: "charge.dispute.created",
        status: "failed",
        error: "boom",
        updated_at: "2026-12-22T12:00:00.000Z",
      },
    ]);

    stripeReportState.intents = [
      {
        id: "pi_missing_1",
        object: "payment_intent",
        status: "succeeded",
        amount: 2500,
        amount_received: 2500,
        created: 1735000000,
        receipt_email: "guest@example.test",
        metadata: { type: "mystery_charge" },
      },
      {
        id: "pi_known",
        object: "payment_intent",
        status: "succeeded",
        amount: 10000,
        amount_received: 10000,
        created: 1734900000,
        metadata: { type: "booking" },
      },
      {
        id: "pi_failed_1",
        object: "payment_intent",
        status: "failed",
        amount: 5000,
        metadata: {},
      },
    ];
    for (const intent of stripeReportState.intents) intents.set(String(intent.id), intent);
  });

  test("anonymous and customer callers are refused", async () => {
    const anonymous = await paymentsGet(jsonRequest("/api/admin/payments", { method: "GET" }));
    expect(anonymous.status).toBe(401);

    const customer = await paymentsGet(
      jsonRequest("/api/admin/payments", { method: "GET", token: "customer-token" })
    );
    expect(customer.status).toBe(403);
  });

  test("the report totals each tender, finds missing intents and lists review items", async () => {
    const response = await paymentsGet(
      jsonRequest("/api/admin/payments", { method: "GET", token: "manager-token" })
    );

    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.report).toMatchObject({
      rowsScanned: 5,
      totalCollected: 205,
      totalRefunded: 30,
      net: 175,
      storeCreditOutstanding: 12,
      ledgerError: null,
    });

    const byTender = Object.fromEntries(body.report.byTender.map((row: Row) => [row.tender, row]));
    expect(byTender.card).toEqual({ tender: "card", collected: 100, refunded: 30, net: 70 });
    expect(byTender.cash).toEqual({ tender: "cash", collected: 90, refunded: 0, net: 90 });
    expect(byTender.store_credit).toEqual({
      tender: "store_credit",
      collected: 15,
      refunded: 0,
      net: 15,
    });

    const byDay = Object.fromEntries(body.report.byDay.map((row: Row) => [row.day, row]));
    expect(byDay["2026-12-21"]).toEqual({
      day: "2026-12-21",
      collected: 55,
      refunded: 30,
      net: 25,
    });

    expect(body.stripeReport).toMatchObject({
      available: 123.45,
      pending: 6.78,
      recentFees: 3.2,
      recentRefunds: 30,
    });
    expect(body.stripeReport.payouts).toHaveLength(1);

    expect(body.reconciliation.stripeChecked).toBe(true);
    expect(body.reconciliation.error).toBeNull();
    expect(body.reconciliation.missingFromLedger.map((row: Row) => row.id)).toEqual([
      "pi_missing_1",
    ]);

    expect(body.reviewOrders).toHaveLength(1);
    expect(body.reviewOrders[0].id).toBe(reviewId);
    expect(body.openDisputes).toHaveLength(1);
    expect(body.disputeHolds).toHaveLength(1);
    expect(body.failedWebhooks).toHaveLength(1);
    expect(body.failedWebhooks[0].event_id).toBe("evt_bad_1");
    expect(body.storeCredits).toHaveLength(2);
  });

  test("marking a review order reviewed clears the review flag", async () => {
    const response = await paymentsPost(
      jsonRequest("/api/admin/payments", {
        token: "manager-token",
        body: { action: "mark_reviewed", bookingId: reviewId },
      })
    );

    expect(response.status).toBe(200);
    expect((await response.json()).ok).toBe(true);
    const stored = db.row("bookings", reviewId)!;
    expect(stored.metadata).toMatchObject({ needs_review: false, reviewed_by: MANAGER });
    expect(typeof stored.metadata.reviewed_at).toBe("string");
  });

  test("a missing intent can be recorded as a review order once", async () => {
    const first = await paymentsPost(
      jsonRequest("/api/admin/payments", {
        token: "manager-token",
        body: { action: "record_intent", paymentIntentId: "pi_missing_1" },
      })
    );
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody).toMatchObject({ ok: true, alreadyRecorded: false });

    const order = db.row("bookings", firstBody.orderId)!;
    expect(order).toMatchObject({
      stripe_payment_id: "pi_missing_1",
      total_amount: 25,
      paid_amount: 25,
      payment_status: "paid",
      status: "pending",
    });
    expect(order.metadata).toMatchObject({
      source: "payment_review",
      needs_review: true,
      review_reason: "reconciled_manually",
    });

    const ledger = ledgerRows(firstBody.orderId);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({
      amount: 25,
      payment_intent_id: "pi_missing_1",
      status: "succeeded",
    });

    const second = await paymentsPost(
      jsonRequest("/api/admin/payments", {
        token: "manager-token",
        body: { action: "record_intent", paymentIntentId: "pi_missing_1" },
      })
    );
    expect(second.status).toBe(200);
    expect((await second.json()).alreadyRecorded).toBe(true);
    expect(ledgerRows(firstBody.orderId)).toHaveLength(1);
  });

  test("an unknown action is refused", async () => {
    const response = await paymentsPost(
      jsonRequest("/api/admin/payments", {
        token: "manager-token",
        body: { action: "do_something_else" },
      })
    );
    expect(response.status).toBe(400);
  });
});
