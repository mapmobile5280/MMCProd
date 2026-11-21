import { beforeEach, describe, expect, mock, test } from "bun:test";

let booking;
let existingFee = null;
let metadataUpdateError = null;
let createCalls = 0;

const fakeStripe = {
  customers: {
    retrieve: async () => ({
      id: "cus_test",
      deleted: false,
      invoice_settings: { default_payment_method: "pm_test" },
    }),
  },
  paymentMethods: {
    list: async () => ({ data: [] }),
  },
  paymentIntents: {
    create: async () => {
      createCalls += 1;
      return { id: "pi_fee_once", status: "succeeded" };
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
    order() {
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
      return Promise.resolve({ error: null }).then(resolve);
    },
  };
  return query;
}

const fakeSupabase = { from: queryFor };

mock.module("@/lib/stripe", () => ({ stripe: fakeStripe }));
mock.module("@/lib/supabase-admin", () => ({ supabaseAdmin: fakeSupabase }));
mock.module("@/lib/stripe-customer", () => ({
  findOrCreateStripeCustomer: async () => ({
    id: "cus_test",
    invoice_settings: { default_payment_method: "pm_test" },
  }),
}));

const { chargeRestockingFee } = await import("../src/lib/card-on-file.ts");

describe("chargeRestockingFee", () => {
  beforeEach(() => {
    createCalls = 0;
    existingFee = null;
    metadataUpdateError = null;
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
});
