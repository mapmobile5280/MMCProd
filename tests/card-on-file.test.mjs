import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

let booking;
let existingFee = null;
let metadataUpdateError = null;
let createCalls = 0;
let captureCalls = 0;
let createParams = [];
let openHold = null;
let activeJobs = [];
let gatewayBlocked = null;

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
  },
  paymentIntents: {
    list: async () => ({ data: openHold ? [openHold] : [] }),
    capture: async (id) => {
      captureCalls += 1;
      return { ...openHold, id, status: "succeeded" };
    },
    cancel: async () => ({ id: "pi_cancelled", status: "canceled" }),
    create: async (params) => {
      createCalls += 1;
      createParams.push(params);
      return { id: createCalls === 1 ? "pi_fee_once" : `pi_fee_${createCalls}`, status: "succeeded" };
    },
  },
};

function queryFor(table) {
  let columns = "";
  let operation = "select";
  const query = {
    select(nextColumns) {
      columns = nextColumns;
      operation = "select";
      return query;
    },
    update() {
      operation = "update";
      return query;
    },
    eq() {
      return query;
    },
    in() {
      return query;
    },
    order() {
      return query;
    },
    not() {
      return query;
    },
    limit() {
      return query;
    },
    async single() {
      return { data: booking, error: null };
    },
    async maybeSingle() {
      if (table === "booking_payments" && columns === "payment_intent_id, amount") {
        return { data: existingFee, error: null };
      }
      return { data: null, error: null };
    },
    async insert(row) {
      if (table === "booking_payments" && row?.payment_type === "restocking_fee") {
        existingFee = {
          payment_intent_id: row.payment_intent_id,
          amount: row.amount,
        };
      }
      return { error: null };
    },
    then(resolve) {
      if (table === "bookings" && operation === "update") {
        return Promise.resolve({ error: metadataUpdateError }).then(resolve);
      }
      if (table === "bookings" && operation === "select") {
        return Promise.resolve({ data: activeJobs, error: null }).then(resolve);
      }
      return Promise.resolve({ error: null }).then(resolve);
    },
  };
  return query;
}

const fakeSupabase = { from: queryFor };

mock.module("@/lib/stripe", () => ({
  stripe: fakeStripe,
  // Bun keeps a module mock for the rest of the run, so this mock must carry
  // the whole surface that other test files' route imports expect.
  stripeGatewayBlocked: () => gatewayBlocked,
  stripeMode: () => "test",
}));
mock.module("@/lib/supabase-admin", () => ({ supabaseAdmin: fakeSupabase }));
mock.module("@/lib/stripe-customer", () => ({
  findOrCreateStripeCustomer: async () => ({
    id: "cus_test",
    invoice_settings: { default_payment_method: "pm_test" },
  }),
}));

const {
  chargeRestockingFee,
  collectOwedLateChangeFees,
  placeCardHold,
  saveCardOnFileFromPaymentIntent,
  appointmentStartMs,
  settlementWindowClosesAt,
  isOutsideCancellationWindow,
  isLateChange,
  lateRescheduleMetadata,
  SETTLEMENT_WINDOW_MS,
} = await import("../src/lib/card-on-file.ts");

beforeEach(() => {
  gatewayBlocked = null;
});

function localDateOffset(days) {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

describe("settlement window", () => {
  test("reads the start of the stored appointment window", () => {
    const start = appointmentStartMs("2026-12-01", "10:00 AM - 12:00 PM");
    expect(start).toBe(new Date(2026, 11, 1, 10, 0, 0).getTime());
  });

  test("settles for one day after the appointment", () => {
    const start = appointmentStartMs("2026-12-01", "10:00 AM - 12:00 PM");
    expect(settlementWindowClosesAt("2026-12-01", "10:00 AM - 12:00 PM")).toBe(
      start + SETTLEMENT_WINDOW_MS
    );
  });

  test("only a change more than a day ahead voids the hold", () => {
    const soon = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const past = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const iso = (date) => date.toISOString().slice(0, 10);

    expect(isOutsideCancellationWindow(iso(soon), "12:00 PM - 2:00 PM")).toBe(true);
    expect(isOutsideCancellationWindow(iso(past), "12:00 PM - 2:00 PM")).toBe(false);
  });

  test("measures the notice against the appointment being moved", () => {
    expect(isLateChange(localDateOffset(0), "12:00 PM - 2:00 PM")).toBe(true);
    expect(isLateChange(localDateOffset(5), "12:00 PM - 2:00 PM")).toBe(false);
    expect(isLateChange("2026-12-01", "No Installation")).toBe(false);
  });
});

describe("chargeRestockingFee", () => {
  beforeEach(() => {
    createCalls = 0;
    captureCalls = 0;
    createParams = [];
    openHold = null;
    existingFee = null;
    metadataUpdateError = null;
    activeJobs = [];
    booking = {
      id: "booking_test",
      user_id: "user_test",
      customer_email: "customer@example.com",
      customer_legal_name: "Test Customer",
      status: "cancelled",
      scheduled_time: "10:00 AM - 11:00 AM",
      metadata: {
        card_on_file_consent: true,
        stripe_customer_id: "cus_test",
      },
    };
  });

  test("does not charge twice when the booking metadata update fails after Stripe succeeds", async () => {
    metadataUpdateError = { message: "metadata write failed" };

    const first = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(first.ok).toBe(true);
    expect(first.alreadyCharged).toBe(false);
    expect(first.paymentIntentId).toBe("pi_fee_once");
    expect(createCalls).toBe(1);
    expect(existingFee).toMatchObject({
      payment_intent_id: "pi_fee_once",
      amount: 20,
    });

    // Simulate a retry while the booking metadata still has no fee id.
    const second = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(second.ok).toBe(true);
    expect(second.alreadyCharged).toBe(true);
    expect(second.paymentIntentId).toBe("pi_fee_once");
    expect(createCalls).toBe(1);
  });

  test("captures the $20 card hold instead of charging the card twice", async () => {
    openHold = {
      id: "pi_hold",
      status: "requires_capture",
      payment_method: "pm_test",
      metadata: { type: "card_hold", user_id: "user_test", booking_id: "booking_test" },
    };

    const result = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(result.ok).toBe(true);
    expect(result.paymentIntentId).toBe("pi_hold");
    expect(captureCalls).toBe(1);
    expect(createCalls).toBe(0);
    expect(existingFee).toMatchObject({
      payment_intent_id: "pi_hold",
      amount: 20,
    });
  });

  test("does not spend a hold that covers a different job", async () => {
    openHold = {
      id: "pi_hold_other",
      status: "requires_capture",
      payment_method: "pm_test",
      metadata: { type: "card_hold", user_id: "user_test", booking_id: "booking_other" },
    };

    const result = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(result.ok).toBe(true);
    expect(result.paymentIntentId).toBe("pi_fee_once");
    expect(captureCalls).toBe(0);
    expect(createCalls).toBe(1);
  });
});

describe("late reschedule fee", () => {
  beforeEach(() => {
    createCalls = 0;
    captureCalls = 0;
    createParams = [];
    openHold = null;
    existingFee = null;
    metadataUpdateError = null;
    activeJobs = [];
    booking = {
      id: "booking_test",
      user_id: "user_test",
      customer_email: "customer@example.com",
      customer_legal_name: "Test Customer",
      status: "confirmed",
      booking_date: localDateOffset(3),
      scheduled_time: "10:00 AM - 11:00 AM",
      metadata: {
        card_on_file_consent: true,
        stripe_customer_id: "cus_test",
        late_reschedule_at: new Date().toISOString(),
      },
    };
  });

  test("pulls the job's own $20 hold on a reschedule inside 24 hours", async () => {
    openHold = {
      id: "pi_hold",
      status: "requires_capture",
      payment_method: "pm_test",
      metadata: { type: "card_hold", user_id: "user_test", booking_id: "booking_test" },
    };

    const result = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(result.ok).toBe(true);
    expect(result.paymentIntentId).toBe("pi_hold");
    expect(captureCalls).toBe(1);
    expect(createCalls).toBe(0);
  });

  test("charges when a late change also dropped the appointment", async () => {
    booking.scheduled_time = "No Installation";
    openHold = {
      id: "pi_hold",
      status: "requires_capture",
      payment_method: "pm_test",
      metadata: { type: "card_hold", user_id: "user_test", booking_id: "booking_test" },
    };

    const result = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(result.ok).toBe(true);
    expect(captureCalls).toBe(1);
  });

  test("does not charge a job that was not rescheduled late", async () => {
    booking.metadata = { card_on_file_consent: true, stripe_customer_id: "cus_test" };

    const result = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(result.ok).toBe(false);
    expect(createCalls).toBe(0);
    expect(captureCalls).toBe(0);
  });
});

describe("lateRescheduleMetadata", () => {
  test("stamps the move without losing card-on-file consent", () => {
    const metadata = lateRescheduleMetadata(
      { card_on_file_consent: true, stripe_customer_id: "cus_test", restocking_fee_attempt: 1 },
      "2026-12-01",
      "10:00 AM - 12:00 PM"
    );

    expect(metadata.card_on_file_consent).toBe(true);
    expect(metadata.stripe_customer_id).toBe("cus_test");
    expect(metadata.restocking_fee_attempt).toBe(1);
    expect(metadata.restocking_fee_reason).toBe("late_reschedule");
    expect(metadata.late_reschedule_from_date).toBe("2026-12-01");
    expect(metadata.late_reschedule_from_time).toBe("10:00 AM - 12:00 PM");
    expect(typeof metadata.late_reschedule_at).toBe("string");
  });

  test("works when the job has no metadata yet", () => {
    const metadata = lateRescheduleMetadata(null, null, null);
    expect(metadata.late_reschedule_from_date).toBeNull();
    expect(metadata.restocking_fee_reason).toBe("late_reschedule");
  });
});

describe("placeCardHold", () => {
  beforeEach(() => {
    createCalls = 0;
    createParams = [];
    openHold = null;
  });

  test("tags each hold with the booking it covers", async () => {
    const result = await placeCardHold({
      customerId: "cus_test",
      paymentMethodId: "pm_new",
      userId: "user_test",
      bookingIds: ["booking_a", "booking_b"],
    });

    expect(result.ok).toBe(true);
    expect(result.amount).toBe(40);
    expect(result.holds.map((hold) => hold.bookingId)).toEqual(["booking_a", "booking_b"]);
    expect(createParams.map((params) => params.metadata.booking_id)).toEqual([
      "booking_a",
      "booking_b",
    ]);
  });
});

describe("collectOwedLateChangeFees", () => {
  test("settles a job the database stamped without a route charging it", async () => {
    createCalls = 0;
    booking = {
      id: "booking_stamped",
      user_id: "user_test",
      status: "confirmed",
      booking_date: localDateOffset(0),
      scheduled_time: "10:00 AM - 12:00 PM",
      metadata: {
        card_on_file_consent: true,
        late_reschedule_at: new Date().toISOString(),
        late_reschedule_from_date: localDateOffset(0),
        late_reschedule_from_time: "10:00 AM - 12:00 PM",
        restocking_fee_reason: "late_reschedule",
      },
    };
    activeJobs = [booking];

    const result = await collectOwedLateChangeFees({ userId: "user_test" });

    expect(result.owed).toBe(1);
    expect(result.collected).toBe(1);
    expect(createCalls).toBe(1);
  });

  test("leaves an already-collected job alone", async () => {
    createCalls = 0;
    booking = {
      id: "booking_paid",
      user_id: "user_test",
      status: "confirmed",
      booking_date: localDateOffset(0),
      scheduled_time: "10:00 AM - 12:00 PM",
      metadata: {
        card_on_file_consent: true,
        late_reschedule_at: new Date().toISOString(),
        restocking_fee_reason: "late_reschedule",
        restocking_fee_payment_intent_id: "pi_already",
      },
    };
    activeJobs = [booking];

    const result = await collectOwedLateChangeFees({ userId: "user_test" });

    expect(result.owed).toBe(0);
    expect(createCalls).toBe(0);
  });
});

describe("gateway block", () => {
  beforeEach(() => {
    gatewayBlocked = "Card payments are blocked while this deployment uses a test key.";
    createCalls = 0;
    captureCalls = 0;
    createParams = [];
    openHold = null;
    activeJobs = [];
    booking = {
      id: "booking_test",
      user_id: "user_test",
      customer_email: "customer@example.com",
      customer_legal_name: "Test Customer",
      status: "cancelled",
      scheduled_time: "10:00 AM - 11:00 AM",
      metadata: { card_on_file_consent: true, stripe_customer_id: "cus_test" },
    };
  });

  afterEach(() => {
    gatewayBlocked = null;
  });

  test("chargeRestockingFee refuses before calling Stripe", async () => {
    const result = await chargeRestockingFee({
      bookingId: "booking_test",
      confirmedWithin24Hours: true,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(createCalls).toBe(0);
    expect(captureCalls).toBe(0);
  });

  test("placeCardHold refuses before creating an authorization", async () => {
    const result = await placeCardHold({
      customerId: "cus_test",
      paymentMethodId: "pm_new",
      userId: "user_test",
      bookingIds: ["booking_a"],
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(createCalls).toBe(0);
  });

  test("saveCardOnFileFromPaymentIntent places no holds", async () => {
    activeJobs = [
      { id: "booking_open", booking_date: localDateOffset(5), scheduled_time: "10:00 AM - 12:00 PM" },
    ];

    const result = await saveCardOnFileFromPaymentIntent({
      customer: "cus_test",
      payment_method: "pm_new",
      metadata: { user_id: "user_test" },
    });

    expect(result).toEqual({ holds: 0, amount: 0 });
    expect(createCalls).toBe(0);
  });
});

describe("saveCardOnFileFromPaymentIntent", () => {
  beforeEach(() => {
    createCalls = 0;
    createParams = [];
    openHold = null;
    activeJobs = [];
  });

  test("places the $20 when the checkout card replaces the paying card", async () => {
    activeJobs = [
      { id: "booking_open", booking_date: localDateOffset(5), scheduled_time: "10:00 AM - 12:00 PM" },
      {
        id: "booking_paid_at_checkout",
        booking_date: localDateOffset(5),
        scheduled_time: "1:00 PM - 3:00 PM",
      },
    ];

    const result = await saveCardOnFileFromPaymentIntent({
      customer: "cus_test",
      payment_method: "pm_new",
      metadata: { user_id: "user_test", booking_id: "booking_paid_at_checkout" },
    });

    expect(result.amount).toBe(20);
    // The job paid for at checkout was just charged on this card.
    expect(createParams.map((params) => params.metadata.booking_id)).toEqual(["booking_open"]);
  });

  test("places nothing when the same card is reused", async () => {
    activeJobs = [
      { id: "booking_open", booking_date: localDateOffset(5), scheduled_time: "10:00 AM - 12:00 PM" },
    ];

    const result = await saveCardOnFileFromPaymentIntent({
      customer: "cus_test",
      payment_method: "pm_test",
      metadata: { user_id: "user_test" },
    });

    expect(result.amount).toBe(0);
    expect(createCalls).toBe(0);
  });
});
