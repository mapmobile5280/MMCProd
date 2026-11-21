import { beforeEach, describe, expect, mock, test } from "bun:test";

let sentEmails = [];
let sentTexts = [];
let currentMetadata = {};
let currentPreferences = {};
let savedMetadata = null;
let savedUpdates = [];

const fakeSupabase = {
  from(table) {
    const query = {
      select() {
        return query;
      },
      update(payload) {
        savedMetadata = payload.metadata;
        savedUpdates.push(payload.metadata);
        return query;
      },
      eq() {
        return query;
      },
      async maybeSingle() {
        if (table === "profiles") {
          return {
            data: {
              email: "profile@example.com",
              phone_number: "3035550199",
              preferences: currentPreferences,
            },
            error: null,
          };
        }
        return { data: { metadata: currentMetadata }, error: null };
      },
      then(resolve) {
        return Promise.resolve({ error: null }).then(resolve);
      },
    };
    return query;
  },
};

mock.module("@/lib/email", () => ({
  isEmailConfigured: () => true,
  sendEmail: async (message) => {
    sentEmails.push(message);
    return { id: "email_test" };
  },
}));

mock.module("@/lib/sms", () => ({
  isSmsConfigured: () => true,
  toE164: () => "+13035550100",
  sendBookingConfirmationSms: async (message) => {
    sentTexts.push({ kind: "confirmation", ...message });
    return { id: "sms_confirmation" };
  },
  sendAppointmentReminderSms: async (message) => {
    sentTexts.push({ kind: "reminder", ...message });
    return { id: "sms_reminder" };
  },
  sendAppointmentUpdateSms: async (message) => {
    sentTexts.push({ kind: "reschedule", ...message });
    return { id: "sms_reschedule" };
  },
}));

mock.module("@/lib/supabase-admin", () => ({ supabaseAdmin: fakeSupabase }));

const {
  appointmentDayKey,
  sendAppointmentConfirmation,
  sendAppointmentReminder,
  sendAppointmentReschedule,
} = await import("../src/lib/appointment-notifications.ts");

function booking(overrides = {}) {
  return {
    id: "booking_test",
    user_id: "user_test",
    customer_email: "customer@example.com",
    customer_preferred_name: "Ada",
    booking_date: "2026-11-19T07:00:00.000Z",
    scheduled_time: "09:00 AM - 11:00 AM",
    tech_contact_phone: "3035550100",
    total_amount: 100,
    paid_amount: 30,
    service_address: "901 S Jason St, Denver, CO",
    install_type: "Mobile Installation",
    metadata: {},
    ...overrides,
  };
}

describe("appointment notifications", () => {
  beforeEach(() => {
    sentEmails = [];
    sentTexts = [];
    currentMetadata = {};
    currentPreferences = {};
    savedMetadata = null;
    savedUpdates = [];
  });

  test("confirmation sends both email and SMS and records the marker", async () => {
    const result = await sendAppointmentConfirmation(booking());

    expect(result).toMatchObject({ email: true, sms: true, skipped: false });
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe("customer@example.com");
    expect(sentEmails[0].subject).toContain("confirmed");
    expect(sentTexts).toHaveLength(1);
    expect(sentTexts[0].kind).toBe("confirmation");
    expect(savedMetadata.appointment_confirmation_sent_at).toBeTruthy();
  });

  test("reminder sends both channels and skips a second run", async () => {
    const result = await sendAppointmentReminder(booking());

    expect(result).toMatchObject({ email: true, sms: true, skipped: false });
    expect(sentEmails[0].subject).toContain("reminder");
    expect(sentTexts[0].kind).toBe("reminder");
    expect(savedMetadata.appointment_reminder_sent_at).toBeTruthy();

    const second = await sendAppointmentReminder(
      booking({ metadata: { appointment_reminder_sent_at: new Date().toISOString() } })
    );

    expect(second.alreadySent).toBe(true);
    expect(sentEmails).toHaveLength(1);
    expect(sentTexts).toHaveLength(1);
  });

  test("respects disabled email and SMS preferences", async () => {
    currentPreferences = { email_updates: false, sms_updates: false };

    const result = await sendAppointmentConfirmation(booking());

    expect(result.email).toBe(false);
    expect(result.sms).toBe(false);
    expect(result.suppressed).toEqual(["email", "sms"]);
    expect(sentEmails).toHaveLength(0);
    expect(sentTexts).toHaveLength(0);
  });

  test("reschedule sends update notices and clears the old reminder marker", async () => {
    const result = await sendAppointmentReschedule(booking());

    expect(result).toMatchObject({ email: true, sms: true });
    expect(sentEmails[0].subject).toContain("updated");
    expect(sentTexts[0].kind).toBe("reschedule");
    expect(savedUpdates.some((update) => update.appointment_reminder_sent_at === null)).toBe(true);
    expect(savedMetadata.appointment_reschedule_sent_at).toBeTruthy();
  });

  test("does not shift date-only appointments to the previous day", () => {
    expect(appointmentDayKey("2026-11-19T00:00:00.000Z")).toBe("2026-11-19");
    expect(appointmentDayKey("2026-11-19T07:00:00.000Z")).toBe("2026-11-19");
  });

  test("skips product-only orders that have no appointment", async () => {
    const result = await sendAppointmentConfirmation(
      booking({ scheduled_time: "No Installation" })
    );

    expect(result.skipped).toBe(true);
    expect(sentEmails).toHaveLength(0);
    expect(sentTexts).toHaveLength(0);
  });
});
