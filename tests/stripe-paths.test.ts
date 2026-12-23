import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { NextRequest } from "next/server";
import { ScratchSupabase, type Row } from "./helpers/scratch-supabase";

/**
 * Security and path coverage for every Stripe route.
 *
 * These tests run the real route handlers. Only Stripe, the database and the
 * side-effect helpers (rate limit, email, promo) are replaced. The database is
 * the in-memory scratch client; Stripe is a fake that records every intent.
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
const OWNER = "11111111-1111-4111-8111-111111111111";
const TECH = "22222222-2222-4222-8222-222222222222";
const MANAGER = "33333333-3333-4333-8333-333333333333";

const db = new ScratchSupabase({
  unique: [
    { table: "booking_payments", column: "payment_intent_id" },
    { table: "bookings", column: "stripe_payment_id" },
  ],
});

let cookieUser: { id: string; email: string } | null = null;
let gatewayBlocked: string | null = null;
let mode: "test" | "live" | "none" = "test";
let webhookEvent: Row | null = null;
let intentSeq = 0;

const intents = new Map<string, Row>();
const createCalls: Array<{ params: Row; options?: Row }> = [];
const refundCreateCalls: Array<{ params: Row; options?: Row }> = [];

const fakeStripe = {
  customers: {
    retrieve: async () => ({
      id: "cus_test",
      deleted: false,
      invoice_settings: { default_payment_method: "pm_test" },
    }),
    update: async () => ({ id: "cus_test" }),
  },
  paymentMethods: {
    list: async () => ({ data: [] }),
    retrieve: async (id: string) => ({ id, customer: "cus_test", card: { brand: "visa", last4: "4242" } }),
    detach: async () => ({ id: "pm_test" }),
  },
  setupIntents: {
    create: async () => ({ id: "seti_test", client_secret: "seti_secret" }),
  },
  paymentIntents: {
    list: async () => ({ data: [] }),
    cancel: async (id: string) => ({ id, status: "canceled" }),
    capture: async (id: string) => ({ id, status: "succeeded" }),
    create: async (params: Row, options?: Row) => {
      createCalls.push({ params, options });
      intentSeq += 1;
      const intent: Row = {
        id: `pi_path_${intentSeq}`,
        client_secret: `secret_${intentSeq}`,
        amount: params.amount,
        currency: params.currency,
        status: "requires_payment_method",
        metadata: params.metadata || {},
        payment_method_types: params.payment_method_types || ["card"],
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
  },
  refunds: {
    list: async () => ({ data: [] }),
    create: async (params: Row, options?: Row) => {
      refundCreateCalls.push({ params, options });
      return { id: "re_test", status: "succeeded", amount: params.amount };
    },
  },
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
  stripeMode: () => mode,
}));
mock.module("@/lib/supabase-admin", () => ({ supabaseAdmin: db }));
mock.module("@supabase/supabase-js", () => ({ createClient: () => db }));
mock.module("@/lib/supabase-server", () => ({ getServerUser: async () => cookieUser }));
mock.module("@/lib/payment-guard", () => ({ guardPaymentRequest: async () => null }));
mock.module("@/lib/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true, remaining: 19, retryAfter: 0 }),
}));
mock.module("@/lib/stripe-customer", () => ({
  findOrCreateStripeCustomer: async () => ({
    id: "cus_test",
    invoice_settings: { default_payment_method: "pm_test" },
  }),
}));
mock.module("@/lib/promo", () => ({
  normalizePromoCode: (value: string) => String(value || "").toUpperCase(),
  resolvePromo: async () => ({ ok: false, error: "Promo not used in this test" }),
  reserveBookingPromo: async () => true,
  redeemBookingPromo: async () => null,
}));
mock.module("@/lib/stripe-tax", () => ({
  CO_RETAIL_DELIVERY_FEE: 0.31,
  calculateOrderTax: async () => ({
    ok: true,
    tax: { taxAmount: 0, salesTax: 0, retailDeliveryFee: 0, calculationId: "tax_test" },
  }),
}));

const { POST: createIntentRoute } = await import("../src/app/api/create-payment-intent/route");
const { POST: confirmPaymentRoute } = await import("../src/app/api/confirm-payment/route");
const { POST: splitPaymentRoute, GET: splitSummaryRoute } = await import(
  "../src/app/api/split-payment/route"
);
const { POST: splitConfirmRoute } = await import("../src/app/api/split-payment/confirm/route");
const { POST: techChargeRoute } = await import("../src/app/api/technician-payment/route");
const { POST: techConfirmRoute } = await import("../src/app/api/technician-payment/confirm/route");
const {
  GET: methodsGet,
  POST: methodsPost,
  PATCH: methodsPatch,
  DELETE: methodsDelete,
} = await import("../src/app/api/payment-methods/route");
const { POST: webhookRoute } = await import("../src/app/api/webhook/stripe/route");
const { POST: staffCreateRoute } = await import("../src/app/api/admin/staff/create/route");
const { POST: staffUpdateRoute } = await import("../src/app/api/admin/staff/update/route");
const { runErpAction } = await import("../src/lib/erp/actions");
const { createBookingToken } = await import("../src/lib/booking-access");

function request(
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

const profiles = [
  {
    id: OWNER,
    role: "customer",
    full_name: "Casey Smith",
    email: "owner@example.test",
    phone_number: "3035550100",
    birthday: "1990-01-01",
    customer_number: "C-261217-111111",
  },
  {
    id: TECH,
    role: "technician",
    full_name: "Terry Technician",
    email: "tech@example.test",
    map_id: "T1",
  },
  {
    id: MANAGER,
    role: "manager",
    full_name: "Mona Manager",
    email: "manager@example.test",
    map_id: "M1",
  },
];

const tokens: Record<string, { id: string; email: string }> = {
  "owner-token": { id: OWNER, email: "owner@example.test" },
  "tech-token": { id: TECH, email: "tech@example.test" },
  "manager-token": { id: MANAGER, email: "manager@example.test" },
};

function seedBooking(overrides: Row = {}): Row {
  const booking: Row = {
    id: crypto.randomUUID(),
    user_id: null,
    status: "confirmed",
    payment_status: "partial",
    payment_method: "card",
    total_amount: 100,
    paid_amount: 0,
    booking_date: "2026-12-20",
    scheduled_time: "10:00 AM - 12:00 PM",
    created_at: "2026-12-01T00:00:00.000Z",
    customer_email: "owner@example.test",
    customer_legal_name: "Casey Smith",
    customer_preferred_name: "Casey",
    tech_contact_phone: "3035550100",
    service_address: "1 Main St, Denver, CO",
    install_type: "Mobile Installation",
    // Notifications are covered by appointment-notifications.test.mjs. Mark
    // them sent here so these route tests never touch email or SMS.
    metadata: { appointment_confirmation_sent_at: "2026-12-01T00:00:00.000Z" },
    arrival_fee_paid: false,
    technician_notes: null,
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
      ...row,
    }))
  );
}

function ledgerRows(bookingId: string) {
  return db.rows("booking_payments").filter((row) => row.booking_id === bookingId);
}

function seedIntent(id: string, overrides: Row = {}) {
  const intent: Row = {
    id,
    object: "payment_intent",
    amount: 10000,
    status: "succeeded",
    metadata: {},
    payment_method_types: ["card"],
    ...overrides,
  };
  intents.set(id, intent);
  return intent;
}

beforeEach(() => {
  db.reset();
  db.seed("profiles", profiles);
  intents.clear();
  createCalls.length = 0;
  refundCreateCalls.length = 0;
  intentSeq = 0;
  cookieUser = null;
  gatewayBlocked = null;
  mode = "test";
  webhookEvent = null;
  db.auth.getUser = async (token: string) => {
    const user = tokens[token];
    return user
      ? { data: { user }, error: null }
      : { data: { user: null }, error: new Error("no session") };
  };
});

/* ------------------------------------------------------- create-payment-intent */

describe("POST /api/create-payment-intent", () => {
  test("refuses every payment when the gateway is blocked", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";
    const booking = seedBooking();

    const response = await createIntentRoute(
      request("/api/create-payment-intent", { body: { bookingId: booking.id } })
    );

    expect(response.status).toBe(503);
    expect(createCalls).toHaveLength(0);
  });

  test("a bare booking id cannot start a payment for an old booking", async () => {
    const booking = seedBooking({ user_id: OWNER });

    const response = await createIntentRoute(
      request("/api/create-payment-intent", { body: { bookingId: booking.id } })
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("missing its access token");
    expect(createCalls).toHaveLength(0);
  });

  test("a signed booking token can pay, and only the billable ledger counts", async () => {
    const booking = seedBooking({ user_id: OWNER, total_amount: 100, paid_amount: 0 });
    seedLedger(booking.id, [
      { amount: 30, payment_type: "deposit", status: "succeeded" },
      { amount: 10, payment_type: "arrival_fee", status: "succeeded" },
      { amount: 20, payment_type: "restocking_fee", status: "succeeded" },
    ]);
    const token = await createBookingToken(booking.id);

    const response = await createIntentRoute(
      request("/api/create-payment-intent", { body: { bookingId: booking.id, token } })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.amount).toBe(70);
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].params.amount).toBe(7000);
  });

  test("the owner session can pay even when paid_amount is stale on the booking row", async () => {
    const booking = seedBooking({ user_id: OWNER, total_amount: 100, paid_amount: 0 });
    seedLedger(booking.id, [{ amount: 40, payment_type: "split", status: "succeeded" }]);

    const response = await createIntentRoute(
      request("/api/create-payment-intent", {
        token: "owner-token",
        body: { bookingId: booking.id },
      })
    );

    expect(response.status).toBe(200);
    expect((await response.json()).amount).toBe(60);
    expect(createCalls[0].params.amount).toBe(6000);
  });

  test("an inactive product cannot be bought through the cart", async () => {
    db.seed("products", [
      { id: "prod_inactive", name: "Old Radio", price: 50, weight_lbs: 2.5, active: false },
    ]);

    const response = await createIntentRoute(
      request("/api/create-payment-intent", {
        body: { cartItems: [{ id: "prod_inactive", quantity: 1, isService: false }] },
      })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("no longer available");
    expect(createCalls).toHaveLength(0);
  });

  test("cart checkout uses the catalog price and the shipping table, not browser numbers", async () => {
    db.seed("products", [
      { id: "prod_active", name: "Dash Camera", price: 50, weight_lbs: 2.5, stock_quantity: 10, is_digital: false, active: true },
    ]);
    db.seed("shipping_rates", [
      {
        id: "ship_co",
        name: "Colorado",
        base_fee: 10,
        per_lb_rate: 1,
        residential_surcharge: 5,
        co_retail_delivery_fee: 0,
        states: ["CO"],
        zip_prefixes: null,
        is_default: true,
        priority: 1,
        active: true,
      },
    ]);

    const response = await createIntentRoute(
      request("/api/create-payment-intent", {
        body: {
          cartItems: [
            { id: "prod_active", quantity: 1, isService: false, price: 0.01 },
          ],
          shippingFee: 0,
          install: {
            shippingAddress: {
              street: "1 Main St",
              city: "Denver",
              state: "CO",
              zip_code: "80202",
            },
            addressType: "residential",
          },
        },
      })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    // 50 product + 10 base + 2.50 weight + 5 residential = 67.50
    expect(body.amount).toBe(67.5);
    expect(createCalls[0].params.amount).toBe(6750);
  });

  test("a closed booking cannot take a payment", async () => {
    const booking = seedBooking({ user_id: OWNER, status: "cancelled" });
    const token = await createBookingToken(booking.id);

    const response = await createIntentRoute(
      request("/api/create-payment-intent", { body: { bookingId: booking.id, token } })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("closed");
  });
});

/* ------------------------------------------------------------- confirm-payment */

describe("POST /api/confirm-payment", () => {
  test("refuses every confirmation when the gateway is blocked", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";

    const response = await confirmPaymentRoute(
      request("/api/confirm-payment", { body: { paymentIntentId: "pi_any" } })
    );

    expect(response.status).toBe(503);
  });

  test("a restocking fee cannot be credited to the booking balance", async () => {
    const booking = seedBooking();
    seedIntent("pi_restock", {
      amount: 2000,
      status: "succeeded",
      metadata: { type: "restocking_fee", booking_id: booking.id },
    });

    const response = await confirmPaymentRoute(
      request("/api/confirm-payment", {
        body: { paymentIntentId: "pi_restock", bookingId: booking.id },
      })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("cannot be recorded here");
    expect(ledgerRows(booking.id)).toHaveLength(0);
    expect(db.row("bookings", booking.id)?.paid_amount).toBe(0);
  });

  test("a captured amount that differs from checkout metadata is refused", async () => {
    const booking = seedBooking();
    seedIntent("pi_mismatch", {
      amount: 9000,
      status: "succeeded",
      metadata: { type: "booking", booking_id: booking.id, booking_amount: "100" },
    });

    const response = await confirmPaymentRoute(
      request("/api/confirm-payment", {
        body: { paymentIntentId: "pi_mismatch", bookingId: booking.id },
      })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("does not match");
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("a full booking payment is recorded once and confirms the job", async () => {
    const booking = seedBooking({
      scheduled_time: "No Installation",
      install_type: "Product Only",
      total_amount: 100,
      paid_amount: 0,
      status: "pending",
      payment_status: "unpaid",
    });
    seedIntent("pi_full", {
      amount: 10000,
      status: "succeeded",
      metadata: { type: "booking", booking_id: booking.id, booking_amount: "100" },
      receipt_email: "owner@example.test",
    });

    const response = await confirmPaymentRoute(
      request("/api/confirm-payment", {
        body: { paymentIntentId: "pi_full", bookingId: booking.id },
      })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.isFullyPaid).toBe(true);
    expect(body.paidAmount).toBe(100);

    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      payment_intent_id: "pi_full",
      amount: 100,
      payment_type: "full",
      status: "succeeded",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 100,
      payment_status: "paid",
      status: "confirmed",
    });
  });
});

/* ----------------------------------------------------------------- split-payment */

describe("POST /api/split-payment", () => {
  test("refuses when the gateway is blocked", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";
    const booking = seedBooking();
    cookieUser = tokens["owner-token"];

    const response = await splitPaymentRoute(
      request("/api/split-payment", { body: { bookingId: booking.id, amount: 20 } })
    );

    expect(response.status).toBe(503);
  });

  test("two equal card legs in the same minute get different idempotency keys", async () => {
    const booking = seedBooking({ user_id: OWNER });
    cookieUser = tokens["owner-token"];

    const first = await splitPaymentRoute(
      request("/api/split-payment", {
        body: { bookingId: booking.id, amount: 20, paymentNumber: 1 },
      })
    );
    const second = await splitPaymentRoute(
      request("/api/split-payment", {
        body: { bookingId: booking.id, amount: 20, paymentNumber: 2 },
      })
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(createCalls).toHaveLength(2);
    expect(createCalls[0].options?.idempotencyKey).not.toBe(
      createCalls[1].options?.idempotencyKey
    );
    expect(createCalls[0].params.metadata.payment_number).toBe("1");
    expect(createCalls[1].params.metadata.payment_number).toBe("2");
  });

  test("a cancelled booking cannot start a split payment", async () => {
    const booking = seedBooking({ user_id: OWNER, status: "cancelled" });
    cookieUser = tokens["owner-token"];

    const response = await splitPaymentRoute(
      request("/api/split-payment", { body: { bookingId: booking.id, amount: 20 } })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("closed");
    expect(createCalls).toHaveLength(0);
  });

  test("a signed booking token can start a split payment", async () => {
    const booking = seedBooking({ user_id: OWNER });
    const token = await createBookingToken(booking.id);

    const response = await splitPaymentRoute(
      request("/api/split-payment", { body: { bookingId: booking.id, amount: 20, token } })
    );

    expect(response.status).toBe(200);
    expect(createCalls).toHaveLength(1);
  });

  test("the summary counts only billable payments", async () => {
    const booking = seedBooking({ user_id: OWNER, total_amount: 100 });
    cookieUser = tokens["owner-token"];
    seedLedger(booking.id, [
      { amount: 30, payment_type: "deposit" },
      { amount: 10, payment_type: "arrival_fee" },
      { amount: 20, payment_type: "restocking_fee" },
    ]);

    const response = await splitSummaryRoute(
      request(`/api/split-payment?bookingId=${booking.id}`, { method: "GET" })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.booking.paidAmount).toBe(30);
    expect(body.booking.remainingAmount).toBe(70);
  });
});

/* --------------------------------------------------------- split-payment/confirm */

describe("POST /api/split-payment/confirm", () => {
  test("refuses when the gateway is blocked", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";

    const response = await splitConfirmRoute(
      request("/api/split-payment/confirm", {
        body: { paymentIntentId: "pi_any", bookingId: "booking_any" },
      })
    );

    expect(response.status).toBe(503);
  });

  test("refuses intent types that have their own handler", async () => {
    const booking = seedBooking();
    seedIntent("pi_in_store", {
      metadata: { type: "in_store_split_card", booking_id: booking.id },
    });

    const response = await splitConfirmRoute(
      request("/api/split-payment/confirm", {
        body: { paymentIntentId: "pi_in_store", bookingId: booking.id },
      })
    );

    expect(response.status).toBe(400);
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("an arrival fee intent splits into a deposit row and a non-creditable fee row", async () => {
    const booking = seedBooking({
      total_amount: 100,
      status: "pending",
      payment_status: "unpaid",
      payment_method: "now",
    });
    seedIntent("pi_arrival", {
      amount: 4000,
      status: "succeeded",
      metadata: {
        type: "arrival_fee",
        booking_id: booking.id,
        deposit_cents: "3000",
        arrival_fee_cents: "1000",
      },
    });

    const response = await splitConfirmRoute(
      request("/api/split-payment/confirm", {
        body: { paymentIntentId: "pi_arrival", bookingId: booking.id },
      })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.paidAmount).toBe(30);
    expect(body.remainingAmount).toBe(70);
    expect(body.isFullyPaid).toBe(false);

    const rows = ledgerRows(booking.id);
    expect(rows.find((row) => row.payment_intent_id === "pi_arrival")).toMatchObject({
      amount: 30,
      payment_type: "deposit",
    });
    expect(rows.find((row) => row.payment_intent_id === "pi_arrival:arrival-fee")).toMatchObject({
      amount: 10,
      payment_type: "arrival_fee",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      payment_method: "arrival",
      arrival_fee_paid: true,
      status: "confirmed",
      paid_amount: 30,
    });
  });
});

/* --------------------------------------------------------- technician payments */

describe("technician payment routes", () => {
  test("creating a technician charge is refused when the gateway is blocked", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";
    const booking = seedBooking();

    const response = await techChargeRoute(
      request("/api/technician-payment", {
        token: "tech-token",
        body: { bookingId: booking.id, amount: 25 },
      })
    );

    expect(response.status).toBe(503);
    expect(createCalls).toHaveLength(0);
  });

  test("a technician charge records its expected amount in metadata", async () => {
    const booking = seedBooking({ user_id: OWNER });

    const response = await techChargeRoute(
      request("/api/technician-payment", {
        token: "tech-token",
        body: { bookingId: booking.id, amount: 25 },
      })
    );

    expect(response.status).toBe(200);
    expect(createCalls[0].params.metadata.type).toBe("technician_additional_charge");
    expect(createCalls[0].params.metadata.amount_cents).toBe("2500");
  });

  test("confirming a technician charge is refused when the gateway is blocked", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";

    const response = await techConfirmRoute(
      request("/api/technician-payment/confirm", {
        token: "tech-token",
        body: { paymentIntentId: "pi_any", bookingId: "booking_any" },
      })
    );

    expect(response.status).toBe(503);
  });

  test("a different intent type cannot be confirmed as a technician charge", async () => {
    const booking = seedBooking();
    seedIntent("pi_wrong_type", {
      amount: 2500,
      metadata: { type: "booking", booking_id: booking.id },
    });

    const response = await techConfirmRoute(
      request("/api/technician-payment/confirm", {
        token: "tech-token",
        body: { paymentIntentId: "pi_wrong_type", bookingId: booking.id },
      })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("not an additional charge");
  });

  test("a captured amount that differs from the staged charge is refused", async () => {
    const booking = seedBooking();
    seedIntent("pi_bad_amount", {
      amount: 2500,
      metadata: {
        type: "technician_additional_charge",
        booking_id: booking.id,
        amount_cents: "3000",
      },
    });

    const response = await techConfirmRoute(
      request("/api/technician-payment/confirm", {
        token: "tech-token",
        body: { paymentIntentId: "pi_bad_amount", bookingId: booking.id },
      })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("does not match");
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("the signed-in technician is credited, not a name sent by the browser", async () => {
    const booking = seedBooking({ total_amount: 100, paid_amount: 20 });
    seedLedger(booking.id, [{ amount: 20, payment_type: "full" }]);
    seedIntent("pi_tech_ok", {
      amount: 2500,
      status: "succeeded",
      metadata: {
        type: "technician_additional_charge",
        booking_id: booking.id,
        amount_cents: "2500",
      },
    });

    const response = await techConfirmRoute(
      request("/api/technician-payment/confirm", {
        token: "tech-token",
        body: {
          paymentIntentId: "pi_tech_ok",
          bookingId: booking.id,
          performedBy: "spoofed-other-user",
        },
      })
    );

    expect(response.status).toBe(200);
    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.payment_intent_id === "pi_tech_ok")).toMatchObject({
      amount: 25,
      payment_type: "additional",
      performed_by: TECH,
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      total_amount: 125,
      paid_amount: 45,
    });
    expect(db.rows("audits").every((row) => row.performed_by === TECH)).toBe(true);
  });
});

/* -------------------------------------------------------------- payment methods */

describe("payment methods gateway guard", () => {
  test("all methods return 503 while the gateway is blocked", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";

    const responses = await Promise.all([
      methodsGet(request("/api/payment-methods", { method: "GET" })),
      methodsPost(request("/api/payment-methods", { body: {} })),
      methodsPatch(request("/api/payment-methods", { method: "PATCH", body: { id: "pm_test" } })),
      methodsDelete(request("/api/payment-methods", { method: "DELETE", body: { id: "pm_test" } })),
    ]);

    expect(responses.map((response) => response.status)).toEqual([503, 503, 503, 503]);
  });

  test("an unblocked request still requires a signed-in user", async () => {
    const response = await methodsGet(request("/api/payment-methods", { method: "GET" }));
    expect(response.status).toBe(401);
  });
});

/* -------------------------------------------------------------------- webhook */

function stripeEvent(type: string, object: Row, livemode = false): Row {
  return {
    id: `evt_${crypto.randomUUID().slice(0, 8)}`,
    type,
    livemode,
    data: { object },
  };
}

describe("POST /api/webhook/stripe", () => {
  test("a blocked gateway acknowledges and ignores a signed event without recording money", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";
    const booking = seedBooking();
    webhookEvent = stripeEvent("payment_intent.succeeded", {
      id: "pi_blocked_signed",
      amount: 10000,
      metadata: { type: "booking", booking_id: booking.id, booking_amount: "100" },
    });
    const req = request("/api/webhook/stripe", { body: {} });
    req.headers.set("stripe-signature", "sig_test");

    const response = await webhookRoute(req);

    expect(response.status).toBe(200);
    expect((await response.json()).ignored).toBe(true);
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("a livemode mismatch is ignored", async () => {
    mode = "test";
    const booking = seedBooking();
    webhookEvent = stripeEvent(
      "payment_intent.succeeded",
      {
        id: "pi_live_event",
        amount: 10000,
        metadata: { type: "booking", booking_id: booking.id, booking_amount: "100" },
      },
      true
    );
    const req = request("/api/webhook/stripe", { body: {} });
    req.headers.set("stripe-signature", "sig_test");

    const response = await webhookRoute(req);

    expect(response.status).toBe(200);
    expect((await response.json()).ignored).toBe(true);
    expect(ledgerRows(booking.id)).toHaveLength(0);
  });

  test("special intent types settle once through the webhook and duplicates are blocked", async () => {
    const booking = seedBooking({
      paid_amount: 0,
      payment_status: "unpaid",
      total_amount: 100,
      technician_notes: null,
    });
    const cases = [
      { type: "restocking_fee", amount: 2500 },
      { type: "technician_additional_charge", amount: 2500 },
      { type: "in_store_split_card", amount: 2500 },
      { type: "card_hold", amount: 2000 },
    ];

    // Deliver every event twice, like a Stripe webhook retry.
    for (const entry of cases) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        webhookEvent = stripeEvent("payment_intent.succeeded", {
          id: `pi_${entry.type}`,
          amount: entry.amount,
          metadata: { type: entry.type, booking_id: booking.id },
        });
        const req = request("/api/webhook/stripe", { body: {} });
        req.headers.set("stripe-signature", "sig_test");
        const response = await webhookRoute(req);
        expect(response.status).toBe(200);
      }
    }

    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(4);
    expect(rows.find((row) => row.payment_intent_id === "pi_technician_additional_charge")).toMatchObject({
      amount: 25,
      payment_type: "additional",
    });
    expect(rows.find((row) => row.payment_intent_id === "pi_in_store_split_card")).toMatchObject({
      amount: 25,
      payment_type: "split_card",
    });
    expect(rows.find((row) => row.payment_intent_id === "pi_restocking_fee")).toMatchObject({
      amount: 25,
      payment_type: "restocking_fee",
    });
    expect(rows.find((row) => row.payment_intent_id === "pi_card_hold")).toMatchObject({
      amount: 20,
      payment_type: "restocking_fee",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      total_amount: 125,
      paid_amount: 50,
      payment_status: "partial",
    });
  });

  test("store credit applied at checkout is recorded as its own tender row", async () => {
    const booking = seedBooking({
      paid_amount: 0,
      payment_status: "unpaid",
      status: "pending",
      total_amount: 100,
      metadata: {
        appointment_confirmation_sent_at: "2026-12-01T00:00:00.000Z",
        store_credit_amount: 30,
        store_credit_id: "promo-credit-1",
        store_credit_code: "CREDIT-ABC123",
        promo_source: "store_credit",
      },
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      webhookEvent = stripeEvent("payment_intent.succeeded", {
        id: "pi_card_with_credit",
        amount: 7000,
        metadata: {
          type: "cart_purchase",
          booking_id: booking.id,
          booking_amount: "70",
          total_booking_amount: "100",
        },
      });
      const req = request("/api/webhook/stripe", { body: {} });
      req.headers.set("stripe-signature", "sig_test");
      const response = await webhookRoute(req);
      expect(response.status).toBe(200);
    }

    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.payment_intent_id === "pi_card_with_credit")).toMatchObject({
      amount: 70,
      payment_method: "card",
    });
    expect(rows.find((row) => row.payment_intent_id === "store-credit-apply-promo-credit-1")).toMatchObject({
      amount: 30,
      payment_method: "store_credit",
      payment_type: "store_credit",
    });
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 100,
      payment_status: "paid",
      status: "confirmed",
    });
  });

  test("a digital product PaymentIntent creates one order, one item and one ledger row", async () => {
    const productId = "7d1a9c1e-0001-4d1a-8a1a-000000000001";
    db.seed("products", [
      {
        id: productId,
        name: "Digital Test",
        price: 1,
        is_digital: true,
        active: true,
        stock_quantity: 0,
      },
    ]);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      webhookEvent = stripeEvent("payment_intent.succeeded", {
        id: "pi_digital_test",
        amount: 100,
        metadata: {
          type: "digital_product",
          product_id: productId,
          product_name: "Digital Test",
          is_digital: "true",
          test_product: "true",
          user_id: OWNER,
          customer_email: "owner@example.test",
        },
      });
      const req = request("/api/webhook/stripe", { body: {} });
      req.headers.set("stripe-signature", "sig_test");
      const response = await webhookRoute(req);
      expect(response.status).toBe(200);
    }

    const orders = db.rows("bookings").filter((row) => row.stripe_payment_id === "pi_digital_test");
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      user_id: OWNER,
      total_amount: 1,
      paid_amount: 1,
      payment_status: "paid",
      status: "confirmed",
      install_type: "Product Only",
      scheduled_time: "No Installation",
    });
    expect(orders[0].metadata).toMatchObject({
      source: "digital_purchase",
      product_id: productId,
      is_digital: true,
    });

    const items = db.rows("booking_items").filter((row) => row.booking_id === orders[0].id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ product_id: productId, quantity: 1, price: 1 });

    const rows = ledgerRows(orders[0].id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      payment_intent_id: "pi_digital_test",
      amount: 1,
      payment_type: "full",
      status: "succeeded",
    });

    const audits = db
      .rows("audits")
      .filter((row) => row.entity_id === orders[0].id && row.action === "PURCHASE");
    expect(audits).toHaveLength(1);
  });

  test("a successful PaymentIntent with unknown metadata creates a flagged review order", async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      webhookEvent = stripeEvent("payment_intent.succeeded", {
        id: "pi_mystery",
        amount: 4200,
        receipt_email: "guest@example.test",
        metadata: { type: "mystery_charge" },
      });
      const req = request("/api/webhook/stripe", { body: {} });
      req.headers.set("stripe-signature", "sig_test");
      const response = await webhookRoute(req);
      expect(response.status).toBe(200);
    }

    const orders = db.rows("bookings").filter((row) => row.stripe_payment_id === "pi_mystery");
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({
      customer_email: "guest@example.test",
      total_amount: 42,
      paid_amount: 42,
      payment_status: "paid",
      status: "pending",
    });
    expect(orders[0].metadata).toMatchObject({
      source: "payment_review",
      needs_review: true,
      review_reason: "unknown_payment_type",
    });

    const rows = ledgerRows(orders[0].id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount: 42, payment_intent_id: "pi_mystery" });

    const reviews = db
      .rows("audits")
      .filter((row) => row.entity_id === orders[0].id && row.action === "PAYMENT_REVIEW");
    expect(reviews).toHaveLength(1);
  });

  test("a matching payment event still settles the booking", async () => {
    const booking = seedBooking({
      total_amount: 100,
      paid_amount: 0,
      status: "pending",
      payment_status: "unpaid",
    });
    webhookEvent = stripeEvent("payment_intent.succeeded", {
      id: "pi_webhook_ok",
      amount: 10000,
      receipt_email: "owner@example.test",
      metadata: { type: "booking", booking_id: booking.id, booking_amount: "100" },
    });
    const req = request("/api/webhook/stripe", { body: {} });
    req.headers.set("stripe-signature", "sig_test");

    const response = await webhookRoute(req);

    expect(response.status).toBe(200);
    const rows = ledgerRows(booking.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].payment_intent_id).toBe("pi_webhook_ok");
    expect(db.row("bookings", booking.id)).toMatchObject({
      paid_amount: 100,
      payment_status: "paid",
      status: "confirmed",
    });
  });
});

/* ------------------------------------------------------- ERP return card refund */

describe("ERP return card refund", () => {
  test("refuses a card refund when the gateway is blocked and writes no return", async () => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";
    db.seed("erp_sales", [
      {
        invoice_number: "INV-100",
        store_code: "DEN",
        customer_name: "Casey Smith",
        subtotal: 100,
        tax: 10,
        total: 110,
        tender: "CARD",
        status: "POSTED",
        stripe_payment_intent_id: "pi_erp_1",
      },
    ]);
    db.seed("erp_sale_items", [
      {
        invoice_number: "INV-100",
        product_code: "P1",
        description: "Radio",
        qty: 1,
        unit_price: 100,
        line_total: 100,
        cost: 50,
      },
    ]);

    const result = await runErpAction(
      "return.process",
      { sub: MANAGER, emp: "E1", store: "DEN", role: "ADMIN" } as unknown as Parameters<
        typeof runErpAction
      >[1],
      {
        invoice_number: "INV-100",
        product_code: "P1",
        qty: "1",
        refund_method: "ORIGINAL TENDER",
        reason: "OTHER",
      }
    );

    expect(result.tone).toBe("error");
    expect(result.text).toContain("CPF4132");
    expect(refundCreateCalls).toHaveLength(0);
    expect(db.rows("erp_returns")).toHaveLength(0);
  });
});

/* --------------------------------------------------------- staff profile role */

describe("POST /api/admin/staff/create", () => {
  test("replaces the temporary customer row with a separate staff profile", async () => {
    const newId = "44444444-4444-4444-8444-444444444444";
    (db.auth as unknown as Row).admin = {
      createUser: async () => ({ data: { user: { id: newId } }, error: null }),
      deleteUser: async () => ({ error: null }),
      listUsers: async () => ({ data: { users: [] }, error: null }),
    };
    db.seed("profiles", [
      {
        id: newId,
        role: "customer",
        full_name: "New Staff",
        email: "new-staff@mapmobileco.com",
        customer_number: "C-261217-444444",
      },
    ]);

    const response = await staffCreateRoute(
      request("/api/admin/staff/create", {
        token: "manager-token",
        body: {
          email: "new-staff@mapmobileco.com",
          full_name: "New Tech",
          role: "technician",
          map_id: "T9",
          password: "Secret123!",
          phone: "3035550100",
        },
      })
    );

    expect(response.status).toBe(200);
    expect(db.row("profiles", newId)).toMatchObject({ role: "technician", map_id: "T9" });
    expect(db.row("profiles", newId)?.customer_number).toBeUndefined();
  });
});

describe("POST /api/admin/staff/update", () => {
  test("refuses to turn a customer account into staff", async () => {
    const response = await staffUpdateRoute(
      request("/api/admin/staff/update", {
        token: "manager-token",
        body: { userId: OWNER, role: "technician" },
      })
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("Customer accounts stay customers");
    expect(db.row("profiles", OWNER)?.role).toBe("customer");
  });
});
