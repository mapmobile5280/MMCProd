import { beforeEach, describe, expect, test } from "bun:test";

// The module graph builds its Supabase/Stripe clients at import time.
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "test-anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "test-service-role-key";
process.env.STRIPE_SECRET_KEY ||= "sk_test_dummy";

// Dependencies are injected rather than mocked: bun shares one module registry
// across test files, so mocking @/lib/card-on-file here would break its own
// suite elsewhere.
const { cancelCustomerBooking } = await import("../src/lib/customer-booking-cancel.ts");

const USER = "9b135b1f-99f5-4550-8452-e0505e5063b4";
const BOOKING = "3ac6c448-c3a0-4fe8-b65d-336bd0924d69";

let booking = null;
let updatePayload = null;
let auditRows = [];
let chargeResult = null;
let chargeCalls = 0;
let releaseCalls = 0;
let lateInsideWindow = false;

function makeDeps() {
  const store = {
    from(table) {
      const query = {
        select() {
          return query;
        },
        update(fields) {
          if (table === "bookings") updatePayload = fields;
          return query;
        },
        insert(rows) {
          if (table === "audits") auditRows.push(...(Array.isArray(rows) ? rows : [rows]));
          return { error: null };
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
        async maybeSingle() {
          return { data: booking, error: null };
        },
        then(resolve) {
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return query;
    },
  };

  return {
    store,
    isLateChange: () => lateInsideWindow,
    chargeRestockingFee: async () => {
      chargeCalls += 1;
      return chargeResult;
    },
    releaseCardHoldsForBooking: async () => {
      releaseCalls += 1;
      return { released: 1 };
    },
  };
}

beforeEach(() => {
  updatePayload = null;
  auditRows = [];
  chargeCalls = 0;
  releaseCalls = 0;
  lateInsideWindow = false;
  chargeResult = { ok: true, alreadyCharged: false, paymentIntentId: "pi_test", amount: 20 };
  booking = {
    id: BOOKING,
    user_id: USER,
    status: "confirmed",
    payment_status: "unpaid",
    booking_date: "2026-11-30",
    scheduled_time: "10:00 AM - 11:00 AM",
    metadata: { card_on_file_consent: true },
  };
});

describe("cancelCustomerBooking", () => {
  test("cancels with plenty of notice and voids the hold instead of charging", async () => {
    const result = await cancelCustomerBooking({
      userId: USER,
      bookingId: BOOKING,
      deps: makeDeps(),
    });

    expect(result.ok).toBe(true);
    expect(result.lateChange).toBe(false);
    expect(result.fee).toBe(null);
    expect(result.holdReleased).toBe(1);
    expect(updatePayload.status).toBe("cancelled");
    expect(updatePayload.metadata.late_cancel_at).toBeUndefined();
    expect(chargeCalls).toBe(0);
    expect(releaseCalls).toBe(1);
    expect(auditRows[0].action).toBe("CANCEL");
    expect(auditRows[0].metadata.late_change).toBe(false);
  });

  test("stamps the late cancel and pulls the $20 inside 24 hours", async () => {
    lateInsideWindow = true;

    const result = await cancelCustomerBooking({
      userId: USER,
      bookingId: BOOKING,
      reason: "car in the shop",
      deps: makeDeps(),
    });

    expect(result.ok).toBe(true);
    expect(result.lateChange).toBe(true);
    expect(result.fee).toEqual({
      ok: true,
      amount: 20,
      paymentIntentId: "pi_test",
      alreadyCharged: false,
    });
    expect(chargeCalls).toBe(1);
    expect(releaseCalls).toBe(0);
    expect(updatePayload.status).toBe("cancelled");
    expect(updatePayload.metadata.late_cancel_at).toBeTruthy();
    expect(updatePayload.metadata.restocking_fee_reason).toBe("late_cancel");
    expect(updatePayload.metadata.late_cancel_from_time).toBe("10:00 AM - 11:00 AM");
    expect(updatePayload.metadata.cancellation_reason).toBe("car in the shop");
    expect(auditRows[0].metadata.late_change).toBe(true);
    expect(auditRows[0].metadata.fee.amount).toBe(20);
  });

  test("still cancels when the fee cannot be collected, and reports why", async () => {
    lateInsideWindow = true;
    chargeResult = { ok: false, error: "No card on file for this booking." };

    const result = await cancelCustomerBooking({
      userId: USER,
      bookingId: BOOKING,
      deps: makeDeps(),
    });

    expect(result.ok).toBe(true);
    expect(result.fee).toEqual({ ok: false, error: "No card on file for this booking." });
    expect(updatePayload.status).toBe("cancelled");
    expect(auditRows[0].metadata.fee.ok).toBe(false);
  });

  test("does not touch a booking that is already cancelled", async () => {
    booking.status = "cancelled";

    const result = await cancelCustomerBooking({
      userId: USER,
      bookingId: BOOKING,
      deps: makeDeps(),
    });

    expect(result.ok).toBe(true);
    expect(result.alreadyCancelled).toBe(true);
    expect(updatePayload).toBe(null);
    expect(chargeCalls).toBe(0);
  });

  test("refuses another customer's booking", async () => {
    const result = await cancelCustomerBooking({
      userId: "00000000-0000-4000-8000-000000000000",
      bookingId: BOOKING,
      deps: makeDeps(),
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(404);
    expect(updatePayload).toBe(null);
  });

  test("refuses a job that is already done", async () => {
    booking.status = "completed";

    const result = await cancelCustomerBooking({
      userId: USER,
      bookingId: BOOKING,
      deps: makeDeps(),
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(409);
    expect(updatePayload).toBe(null);
    expect(chargeCalls).toBe(0);
  });

  test("rejects a malformed booking id without querying", async () => {
    const result = await cancelCustomerBooking({
      userId: USER,
      bookingId: "nope",
      deps: makeDeps(),
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe(404);
  });
});
