import { beforeEach, describe, expect, mock, test } from "bun:test";

let booking;
let updatePayload = null;
let updatePayloads = [];
let auditRows = [];
let createCalls = 0;

function queryFor(table) {
  let operation = "select";
  const query = {
    select() {
      operation = operation === "update" ? "update-selected" : "select";
      return query;
    },
    update(fields) {
      operation = "update";
      if (table === "bookings") {
        updatePayload = fields;
        updatePayloads.push(fields);
      }
      return query;
    },
    insert(rows) {
      if (table === "audits") auditRows.push(...(Array.isArray(rows) ? rows : [rows]));
      return { error: null };
    },
    eq() {
      return query;
    },
    in() {
      return query;
    },
    not() {
      return query;
    },
    neq() {
      return query;
    },
    gte() {
      return query;
    },
    lte() {
      return query;
    },
    lt() {
      return query;
    },
    order() {
      return query;
    },
    limit() {
      return query;
    },
    async maybeSingle() {
      if (table === "booking_payments") return { data: null, error: null };
      return { data: booking, error: null };
    },
    async single() {
      // Supabase returns the row it just wrote; later reads in the same call
      // (the fee re-reads the booking) must see that write.
      if (operation === "update-selected") {
        booking = { ...booking, ...updatePayload };
      }
      return { data: booking, error: null };
    },
    then(resolve) {
      return Promise.resolve({ data: [], error: null }).then(resolve);
    },
  };
  return query;
}

const fakeSupabase = { from: queryFor };

const fakeStripe = {
  customers: {
    retrieve: async () => ({
      id: "cus_test",
      deleted: false,
      invoice_settings: { default_payment_method: "pm_test" },
    }),
    update: async () => ({ id: "cus_test" }),
  },
  paymentMethods: { list: async () => ({ data: [] }) },
  paymentIntents: {
    list: async () => ({ data: [] }),
    create: async () => {
      createCalls += 1;
      return { id: "pi_fee", status: "succeeded" };
    },
    capture: async () => {
      throw new Error("no hold");
    },
    cancel: async () => ({ id: "pi_cancelled", status: "canceled" }),
    retrieve: async () => ({ id: "pi_hold", status: "canceled" }),
  },
};

mock.module("@/lib/stripe", () => ({
  stripe: fakeStripe,
  // Bun keeps a module mock for the rest of the run, so this mock must carry
  // the whole surface that other test files' route imports expect.
  stripeGatewayBlocked: () => null,
  stripeMode: () => "test",
}));
mock.module("@/lib/supabase-admin", () => ({ supabaseAdmin: fakeSupabase }));
mock.module("@/lib/stripe-customer", () => ({
  findOrCreateStripeCustomer: async () => ({
    id: "cus_test",
    invoice_settings: { default_payment_method: "pm_test" },
  }),
}));

const { applyCustomerBookingEdit } = await import("../src/lib/customer-booking-edit.ts");

function daysFromNow(days) {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

function baseBooking(overrides = {}) {
  return {
    id: "791c1ebc-4063-44e1-9620-d5ea62325a9b",
    user_id: "user_1",
    status: "confirmed",
    payment_status: "unpaid",
    booking_date: daysFromNow(5),
    scheduled_time: "10:00 AM - 12:00 PM",
    total_amount: 324.88,
    metadata: { card_on_file_consent: true },
    ...overrides,
  };
}

beforeEach(() => {
  booking = baseBooking();
  updatePayload = null;
  updatePayloads = [];
  auditRows = [];
  createCalls = 0;
});

describe("applyCustomerBookingEdit", () => {
  test("a paid job saves the whole edit and keeps the totals it was paid on", async () => {
    booking = baseBooking({ payment_status: "paid" });

    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: booking.booking_date,
      scheduledTime: booking.scheduled_time,
      updates: {
        customer_legal_name: "Demo Customer",
        total_amount: 324.88,
        tax_amount: 12,
        fee_amount: 3,
        // Never client-writable.
        payment_status: "unpaid",
        paid_amount: 0,
        status: "cancelled",
        user_id: "someone_else",
        metadata: {},
      },
    });

    expect(result.ok).toBe(true);
    expect(result.moneyLocked).toBe(true);
    expect(updatePayloads[0].customer_legal_name).toBe("Demo Customer");
    expect(updatePayloads[0].total_amount).toBeUndefined();
    expect(updatePayloads[0].tax_amount).toBeUndefined();
    expect(updatePayloads[0].fee_amount).toBeUndefined();
    expect(updatePayloads[0].payment_status).toBeUndefined();
    expect(updatePayloads[0].paid_amount).toBeUndefined();
    expect(updatePayloads[0].status).toBeUndefined();
    expect(updatePayloads[0].user_id).toBeUndefined();
    expect(updatePayloads[0].metadata).toBeUndefined();
  });

  test("a paid job reports a price change instead of dropping it", async () => {
    booking = baseBooking({ payment_status: "paid", total_amount: 324.88 });

    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: booking.booking_date,
      scheduledTime: booking.scheduled_time,
      updates: { total_amount: 400 },
    });

    expect(result.ok).toBe(true);
    expect(result.priceChange).toEqual({
      requestedTotal: 400,
      paidTotal: 324.88,
      difference: 75.12,
    });
    // The paid amount is not rewritten...
    expect(updatePayloads[0].total_amount).toBeUndefined();
    // ...but the difference is recorded on the job for the office.
    expect(updatePayloads[0].metadata.edit_price_change.difference).toBe(75.12);
    expect(updatePayloads[0].metadata.edit_price_change.paidTotal).toBe(324.88);
    expect(auditRows[0].metadata.price_change.difference).toBe(75.12);
  });

  test("an unpaid job never rewrites its total and flags the difference", async () => {
    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: booking.booking_date,
      scheduledTime: booking.scheduled_time,
      updates: { total_amount: 240.5 },
    });

    expect(result.ok).toBe(true);
    expect(result.moneyLocked).toBe(false);
    expect(updatePayloads[0].total_amount).toBeUndefined();
    expect(result.priceChange).toEqual({
      requestedTotal: 240.5,
      paidTotal: 324.88,
      difference: -84.38,
    });
    expect(updatePayloads[0].metadata.edit_price_change.difference).toBe(-84.38);
  });

  test("a customer cannot swap the installation package on an existing booking", async () => {
    booking = baseBooking({ service_id: "11111111-1111-4111-8111-111111111111" });

    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: booking.booking_date,
      scheduledTime: booking.scheduled_time,
      updates: { service_id: "22222222-2222-4222-8222-222222222222" },
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(409);
    expect(result.error).toContain("cancel this booking and place a new order");
    expect(updatePayloads).toHaveLength(0);
  });

  test("a late move stamps the job and pulls its $20", async () => {
    booking = baseBooking({ booking_date: daysFromNow(0), scheduled_time: "10:00 AM" });

    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: daysFromNow(2),
      scheduledTime: "02:00 PM - 03:00 PM",
      updates: { customer_legal_name: "Demo Customer" },
    });

    expect(result.ok).toBe(true);
    expect(result.lateChange).toBe(true);
    expect(updatePayloads[0].scheduled_time).toBe("02:00 PM - 03:00 PM");
    expect(updatePayloads[0].booking_date).toBe(daysFromNow(2));
    expect(updatePayloads[0].metadata.late_reschedule_at).toBeTruthy();
    expect(updatePayloads[0].metadata.late_reschedule_from_time).toBe("10:00 AM");
    expect(updatePayloads[0].metadata.restocking_fee_reason).toBe("late_reschedule");
    // Date, time and details are one write: a paid job cannot half-save.
    expect(updatePayloads[0].customer_legal_name).toBe("Demo Customer");

    expect(createCalls).toBe(1);
    expect(result.fee?.ok).toBe(true);
    expect(result.fee?.amount).toBe(20);
    expect(auditRows.map((row) => row.action).sort()).toEqual(["RESCHEDULE", "UPDATE_BOOKING"]);
  });

  test("a move with more than a day's notice charges nothing and stamps nothing", async () => {
    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: daysFromNow(6),
      scheduledTime: "08:00 AM - 09:00 AM",
    });

    expect(result.ok).toBe(true);
    expect(result.lateChange).toBe(false);
    expect(result.fee).toBeNull();
    expect(createCalls).toBe(0);
    expect(updatePayloads[0].metadata).toBeUndefined();
    expect(updatePayloads[0].booking_date).toBe(daysFromNow(6));
  });

  test("an edit without a move leaves the appointment and fee alone", async () => {
    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: booking.booking_date,
      scheduledTime: booking.scheduled_time,
      updates: { tech_contact_phone: "3035550100" },
    });

    expect(result.ok).toBe(true);
    expect(result.moved).toBe(false);
    expect(updatePayloads[0].booking_date).toBeUndefined();
    expect(updatePayloads[0].scheduled_time).toBeUndefined();
    expect(updatePayloads[0].metadata).toBeUndefined();
    expect(updatePayloads[0].tech_contact_phone).toBe("3035550100");
  });

  test("someone else's booking is not editable", async () => {
    const result = await applyCustomerBookingEdit({
      userId: "intruder",
      bookingId: booking.id,
      bookingDate: booking.booking_date,
      scheduledTime: booking.scheduled_time,
      updates: { customer_legal_name: "Nope" },
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(404);
    expect(updatePayloads).toHaveLength(0);
  });

  test("a completed job cannot be moved", async () => {
    booking = baseBooking({ status: "completed" });

    const result = await applyCustomerBookingEdit({
      userId: "user_1",
      bookingId: booking.id,
      bookingDate: daysFromNow(2),
      scheduledTime: "02:00 PM",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(updatePayloads).toHaveLength(0);
  });
});
