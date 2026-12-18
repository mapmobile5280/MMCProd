import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { NextRequest } from "next/server";
import { ScratchSupabase, type Row } from "./helpers/scratch-supabase";

/**
 * Route-level coverage for in-store split payments.
 *
 * These run the real handlers. Only the database and Stripe are replaced: the
 * database is the in-memory scratch client (booking_payments keeps its unique
 * payment_intent_id, like Postgres), and Stripe is a small fake that holds the
 * intents the route creates. The role gate is the production `requireOperator`,
 * so a customer token is refused by the same code that runs in production.
 */

const env = process.env as Record<string, string | undefined>;
env.NODE_ENV = "development";
env.NEXT_PUBLIC_SITE_URL = "https://mapmobile.test";
env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
env.SUPABASE_SERVICE_ROLE_KEY = "scratch-test-key";

const SALES = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MANAGER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CUSTOMER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TECHNICIAN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SITE = "https://mapmobile.test";

const db = new ScratchSupabase({
  // The real table has `booking_payments_payment_intent_id_key` (migration
  // 2026-11-17), which is what makes a retried confirm harmless.
  unique: [{ table: "booking_payments", column: "payment_intent_id" }],
});

const people: Record<string, { id: string; email: string; role: string }> = {
  "sales-token": { id: SALES, email: "sales@mapmobile.test", role: "salesperson" },
  "manager-token": { id: MANAGER, email: "manager@mapmobile.test", role: "manager" },
  "customer-token": { id: CUSTOMER, email: "customer@example.test", role: "customer" },
  "tech-token": { id: TECHNICIAN, email: "tech@mapmobile.test", role: "technician" },
};

const intents = new Map<string, Row>();
const audits: Row[] = [];
const refundListCalls: Row[] = [];
const refundCreateCalls: Row[] = [];
let searches = 0;
let gatewayBlocked: string | null = null;

const fakeStripe = {
  paymentIntents: {
    create: async (params: Row) => {
      const intent: Row = {
        id: `pi_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
        client_secret: `secret_${crypto.randomUUID()}`,
        amount: params.amount,
        currency: params.currency,
        status: "requires_payment_method",
        metadata: params.metadata,
        created: Math.floor(Date.now() / 1000),
      };
      intents.set(intent.id, intent);
      return intent;
    },
    retrieve: async (id: string) => {
      const intent = intents.get(id);
      if (!intent) throw new Error(`No such payment_intent: ${id}`);
      return intent;
    },
    search: async () => {
      searches += 1;
      throw new Error("the split route must not search Stripe intents");
    },
  },
  refunds: {
    list: async (params: Row) => {
      refundListCalls.push(params);
      return { data: [] };
    },
    create: async (params: Row) => {
      refundCreateCalls.push(params);
      return { id: "re_test", status: "succeeded", amount: params.amount };
    },
  },
};

mock.module("@supabase/supabase-js", () => ({ createClient: () => db }));
// The audit write is a side effect on another table; capture it so the test can
// count entries without depending on the audits table's own client.
mock.module("@/lib/job-audit", () => ({
  writeJobConsoleAudit: async (bookingId: string, actor: Row, entry: Row) => {
    audits.push({ entity_id: bookingId, performed_by: actor.id, ...entry });
    return true;
  },
}));
mock.module("@/lib/in-store-gateway", () => ({
  inStoreGateway: () => ({ stripe: fakeStripe, blocked: gatewayBlocked }),
}));
mock.module("@/lib/stripe", () => ({
  stripe: fakeStripe,
  stripeGatewayBlocked: () => gatewayBlocked,
  stripeMode: () => "test",
}));

const { POST: splitPayment } = await import("../src/app/api/admin/in-store/split-payment/route");
const { POST: jobConsole } = await import("../src/app/api/admin/job-console/route");
const { recomputeBookingBalance } = await import("../src/lib/ledger");

/* ------------------------------------------------------------------ helpers */

function post(token: string | null, body: unknown) {
  const headers = new Headers({ "content-type": "application/json" });
  if (token) headers.set("authorization", `Bearer ${token}`);
  return new Request(`${SITE}/api/admin/in-store/split-payment`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

function split(token: string | null, body: unknown) {
  return splitPayment(post(token, body));
}

function consolePost(token: string, body: unknown) {
  return jobConsole(post(token, body));
}

function seedBooking(overrides: Row = {}): Row {
  const booking: Row = {
    id: crypto.randomUUID(),
    user_id: null,
    customer_email: "customer@example.test",
    customer_legal_name: "Test Customer",
    booking_date: null,
    scheduled_time: "09:00 AM",
    status: "confirmed",
    payment_status: "partial",
    total_amount: 100,
    paid_amount: 0,
    metadata: {},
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
      payment_method: "cash",
      payment_type: "manual",
      status: "succeeded",
      notes: null,
      ...row,
    }))
  );
}

function ledgerRows(bookingId: string) {
  return db.rows("booking_payments").filter((row) => row.booking_id === bookingId);
}

beforeEach(() => {
  db.reset();
  intents.clear();
  audits.length = 0;
  refundListCalls.length = 0;
  refundCreateCalls.length = 0;
  searches = 0;
  gatewayBlocked = null;

  db.auth.getUser = async (token: string) => {
    const person = people[token];
    return person
      ? { data: { user: { id: person.id, email: person.email } }, error: null }
      : { data: { user: null }, error: new Error("no session") };
  };

  db.seed("profiles", [
    { id: SALES, role: "salesperson", full_name: "Sara Sales", email: people["sales-token"].email, map_id: "S1" },
    { id: MANAGER, role: "manager", full_name: "Mona Manager", email: people["manager-token"].email, map_id: "M1" },
    { id: CUSTOMER, role: "customer", full_name: "Casey Customer", email: people["customer-token"].email },
    { id: TECHNICIAN, role: "technician", full_name: "Terry Technician", email: people["tech-token"].email },
  ]);
});

/* ---------------------------------------------------------------- role gate */

describe("POST /api/admin/in-store/split-payment role gate", () => {
  test("an anonymous caller is refused before any money is recorded", async () => {
    const booking = seedBooking();

    const response = await split(null, { action: "cash", bookingId: booking.id, amount: 10 });

    expect(response.status).toBe(401);
    expect(ledgerRows(booking.id)).toHaveLength(0);
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(0);
  });

  test("a customer token is refused, so the counter flow cannot be started online", async () => {
    const booking = seedBooking();

    const response = await split("customer-token", {
      action: "card_intent",
      bookingId: booking.id,
      amount: 20,
    });

    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe("This action needs a higher staff role");
    expect(intents.size).toBe(0);
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("a technician is refused too: only sales staff run a sale", async () => {
    const booking = seedBooking();

    const response = await split("tech-token", { action: "cash", bookingId: booking.id, amount: 10 });

    expect(response.status).toBe(403);
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("a salesperson may take the cash part, and the ledger and balance record it", async () => {
    const booking = seedBooking();

    const response = await split("sales-token", {
      action: "cash",
      bookingId: booking.id,
      amount: 10,
      salesman: "Sara Sales",
    });

    expect(response.status).toBe(200);

    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 10, payment_type: "split_cash", payment_method: "cash" });
    expect(String(rows[0].payment_intent_id).startsWith("cash-")).toBe(true);
    expect(db.row("bookings", booking.id)).toMatchObject({ paid_amount: 10, payment_status: "partial" });

    const body = await response.json();
    expect(body.balance).toMatchObject({ paid: 10, total: 100, paymentStatus: "partial" });
  });
});

/* ------------------------------------------------------------- card confirm */

describe("POST /api/admin/in-store/split-payment card confirm", () => {
  async function takeCardPart(bookingId: string, amount = 20) {
    const response = await split("sales-token", { action: "card_intent", bookingId, amount });
    expect(response.status).toBe(200);
    const body = await response.json();
    intents.get(body.paymentIntentId)!.status = "succeeded";
    return { paymentIntentId: body.paymentIntentId as string, body };
  }

  test("opening a card part never searches Stripe for an old intent", async () => {
    const booking = seedBooking();

    const { body } = await takeCardPart(booking.id);

    expect(searches).toBe(0);
    expect(body.reused).toBeUndefined();
    expect(body.amount).toBe(20);
    expect(body.outstanding).toBe(100);
  });

  test("a duplicate confirm records the card part once", async () => {
    const booking = seedBooking();
    const { paymentIntentId } = await takeCardPart(booking.id);

    const first = await split("sales-token", {
      action: "card_confirm",
      bookingId: booking.id,
      paymentIntentId,
    });
    const second = await split("sales-token", {
      action: "card_confirm",
      bookingId: booking.id,
      paymentIntentId,
    });

    expect(first.status).toBe(200);
    expect((await first.json()).alreadyRecorded).toBe(false);
    expect(second.status).toBe(200);
    expect((await second.json()).alreadyRecorded).toBe(true);

    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 20, payment_type: "split_card", payment_method: "card" });
    expect(rows[0].payment_intent_id).toBe(paymentIntentId);
    expect(db.row("bookings", booking.id)).toMatchObject({ paid_amount: 20, payment_status: "partial" });

    // The audit trail also gets one entry, not two.
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe("In-store split · card part");
    expect(audits[0].entity_id).toBe(booking.id);
  });

  test("a card part cannot be more than the balance still owed", async () => {
    const booking = seedBooking();

    const response = await split("sales-token", { action: "card_intent", bookingId: booking.id, amount: 120 });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("$100.00 still owed");
    expect(intents.size).toBe(0);
  });

  test("arrival and restocking fees do not reduce what the card part can collect", async () => {
    const booking = seedBooking({ payment_status: "partial" });
    seedLedger(booking.id, [
      { amount: 30, payment_type: "deposit" },
      { amount: 10, payment_type: "arrival_fee" },
      { amount: 20, payment_type: "restocking_fee" },
    ]);

    const ok = await split("sales-token", { action: "card_intent", bookingId: booking.id, amount: 70 });
    expect(ok.status).toBe(200);

    const tooMuch = await split("sales-token", { action: "card_intent", bookingId: booking.id, amount: 71 });
    expect(tooMuch.status).toBe(400);
    expect((await tooMuch.json()).error).toContain("$70.00 still owed");
  });

  test("card confirm refuses a card part larger than the balance still owed", async () => {
    const booking = seedBooking();
    const paymentIntentId = "pi_overpaid_card";
    intents.set(paymentIntentId, {
      id: paymentIntentId,
      amount: 12000,
      status: "succeeded",
      metadata: {
        type: "in_store_split_card",
        booking_id: booking.id,
        salesman: "Sara Sales",
      },
    });

    const response = await split("sales-token", {
      action: "card_confirm",
      bookingId: booking.id,
      paymentIntentId,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("$100.00 still owed");
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("a blocked gateway refuses card intent and card confirm, but cash still works", async () => {
    const booking = seedBooking();
    const { paymentIntentId } = await takeCardPart(booking.id);
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";

    const intent = await split("sales-token", { action: "card_intent", bookingId: booking.id, amount: 10 });
    expect(intent.status).toBe(503);

    const confirm = await split("sales-token", {
      action: "card_confirm",
      bookingId: booking.id,
      paymentIntentId,
    });
    expect(confirm.status).toBe(503);

    const cash = await split("sales-token", { action: "cash", bookingId: booking.id, amount: 10 });
    expect(cash.status).toBe(200);
    expect(ledgerRows(booking.id)).toHaveLength(1);
    expect(ledgerRows(booking.id)[0].payment_type).toBe("split_cash");
  });
});

/* ---------------------------------------------------------- cash refund cap */

describe("POST /api/admin/job-console cash refund", () => {
  function splitJob() {
    const booking = seedBooking({ paid_amount: 30 });
    seedLedger(booking.id, [
      { amount: 20, payment_intent_id: "pi_split_card_1", payment_method: "card", payment_type: "split_card" },
      { amount: 10, payment_intent_id: `cash-${crypto.randomUUID()}`, payment_method: "cash", payment_type: "split_cash" },
    ]);
    return booking;
  }

  test("a cash refund cannot be larger than the cash taken on the job", async () => {
    const booking = splitJob();

    const response = await consolePost("sales-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 15,
      tender: "cash",
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("Only $10.00 of this job was taken in cash");
    expect(ledgerRows(booking.id)).toHaveLength(2);
  });

  test("a cash refund within the cash taken is recorded as a negative row", async () => {
    const booking = splitJob();

    const response = await consolePost("sales-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 10,
      tender: "cash",
    });

    expect(response.status).toBe(200);

    const refunds = ledgerRows(booking.id).filter((row) => Number(row.amount) < 0);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ amount: -10, payment_method: "cash", payment_type: "refund" });
    expect(db.row("bookings", booking.id)).toMatchObject({ paid_amount: 20, payment_status: "partial" });
  });

  test("a card refund is refused when the gateway is blocked, but cash still works", async () => {
    const booking = seedBooking({ paid_amount: 30 });
    seedLedger(booking.id, [
      { amount: 30, payment_intent_id: "pi_job_card_1", payment_method: "card", payment_type: "deposit" },
    ]);
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";

    const card = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 10,
      tender: "card",
      reason: "test",
    });
    expect(card.status).toBe(503);
    expect(refundListCalls).toHaveLength(0);
    expect(refundCreateCalls).toHaveLength(0);
    expect(ledgerRows(booking.id).filter((row) => Number(row.amount) < 0)).toHaveLength(0);

    seedLedger(booking.id, [
      { amount: 20, payment_intent_id: `cash-${crypto.randomUUID()}`, payment_method: "cash", payment_type: "split_cash" },
    ]);
    const cash = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 10,
      tender: "cash",
      reason: "test",
    });
    expect(cash.status).toBe(200);
    expect(ledgerRows(booking.id).filter((row) => Number(row.amount) < 0)).toHaveLength(1);
  });

  test("an arrival-fee ledger suffix is never sent to Stripe as an intent id", async () => {
    const booking = seedBooking({ paid_amount: 30 });
    seedLedger(booking.id, [
      { amount: 30, payment_intent_id: "pi_arrival_real", payment_method: "card", payment_type: "deposit" },
      { amount: 10, payment_intent_id: "pi_arrival_real:arrival-fee", payment_method: "card", payment_type: "arrival_fee" },
    ]);

    const response = await consolePost("manager-token", {
      action: "refund",
      bookingId: booking.id,
      amount: 10,
      tender: "card",
      reason: "test",
    });

    expect(response.status).toBe(200);
    expect(refundListCalls).toEqual([{ payment_intent: "pi_arrival_real", limit: 100 }]);
    expect(refundCreateCalls).toHaveLength(1);
    expect(refundCreateCalls[0].payment_intent).toBe("pi_arrival_real");
  });
});

/* --------------------------------------------------------------- ledger balance */

describe("ledger recompute", () => {
  test("arrival and restocking fees do not count toward the job total", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 0, payment_status: "unpaid" });
    seedLedger(booking.id, [
      { amount: 30, payment_type: "deposit" },
      { amount: 10, payment_type: "arrival_fee" },
      { amount: 20, payment_type: "restocking_fee" },
      { amount: 10, payment_type: "split_card" },
    ]);

    const balance = await recomputeBookingBalance(booking.id);

    expect(balance).toEqual({ paid: 40, total: 100, paymentStatus: "partial" });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 40,
      payment_status: "partial",
    });
  });
});
