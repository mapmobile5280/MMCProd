import { beforeEach, describe, expect, mock, test } from "bun:test";
import { ScratchSupabase, type Row } from "./helpers/scratch-supabase";

/**
 * Route-level coverage for accepting a job and heading out to it.
 *
 * `job-window.test.ts` proves the rules; this file proves the routes are wired
 * to them: the hub cookie is required, the job in the URL is the job that
 * changes, accepting writes `accepted` (never `en_route`), and "on my way" is
 * refused until the job's own window opens. The Supabase client is replaced by
 * an in-memory scratch database, so these exercise the real handlers.
 */

const env = process.env as Record<string, string | undefined>;
env.TECH_SESSION_SECRET = "route-test-secret";
env.NODE_ENV = "development";
env.NEXT_PUBLIC_SITE_URL = "https://mapmobile.test";
// Never let an unmocked import reach the real project: the scratch client is
// mocked below, and this keeps a mistake pointed at a dead local port instead.
env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
env.SUPABASE_SERVICE_ROLE_KEY = "scratch-test-key";

const TECH_A = "11111111-1111-4111-8111-111111111111";
const TECH_B = "22222222-2222-4222-8222-222222222222";
const SITE = "https://mapmobile.test";

const db = new ScratchSupabase();
const audits: Record<string, any>[] = [];

mock.module("@/lib/supabase-admin", () => ({ supabaseAdmin: db }));
mock.module("@/lib/audit-logger", () => ({
  logAudit: async (options: Record<string, any>) => {
    audits.push(options);
  },
}));

const { createTechSessionToken } = await import("../src/lib/tech-session");
const { POST: acceptJob } = await import("../src/app/api/tech/jobs/[bookingId]/accept/route");
const { POST: goEnRoute } = await import("../src/app/api/tech/jobs/[bookingId]/en-route/route");

const techToken = createTechSessionToken({
  sub: TECH_A,
  role: "technician",
  mapId: "100",
  ver: 0,
})!.token;

beforeEach(() => {
  db.reset();
  audits.length = 0;
  db.seed("profiles", [
    { id: TECH_A, role: "technician", session_version: 0, tech_status: "available", staff_removed_at: null },
    { id: TECH_B, role: "technician", session_version: 0, tech_status: "available", staff_removed_at: null },
  ]);
});

/* ------------------------------------------------------------------ helpers */

function localDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function timeLabel(date: Date) {
  const hours = date.getHours();
  const suffix = hours >= 12 ? "PM" : "AM";
  const display = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(display).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")} ${suffix}`;
}

function daysFromNow(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date;
}

/** A booking two weeks out: accepted today, not drivable today. */
function futureBooking(overrides: Row = {}): Row {
  const booking: Row = {
    id: crypto.randomUUID(),
    user_id: null,
    // No addresses/services rows exist in the scratch database on purpose:
    // accepting used to 404 because the query embedded those tables, and
    // `bookings` has no foreign keys declared.
    address_id: "addr-1",
    service_id: "svc-1",
    vehicle_id: null,
    booking_date: `${localDate(daysFromNow(14))}T00:00:00`,
    scheduled_time: "09:00 AM",
    status: "confirmed",
    payment_status: "unpaid",
    assigned_tech_id: null,
    latitude: null,
    longitude: null,
    metadata: { job_minutes: 120 },
    created_at: new Date().toISOString(),
    ...overrides,
  };
  db.seed("bookings", [booking]);
  return booking;
}

/** A booking due in half an hour, so its route window is open right now. */
function dueNowBooking(overrides: Row = {}): Row {
  const start = new Date(Date.now() + 30 * 60_000);
  const now = new Date();

  // Just before midnight the next two hours belong to tomorrow, which correctly
  // keeps the window shut until midnight. Pin the job to today's last minutes
  // instead so the "allowed" branch is genuinely open.
  if (localDate(start) !== localDate(now)) {
    start.setTime(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 50).getTime());
  }

  return futureBooking({
    booking_date: `${localDate(start)}T00:00:00`,
    scheduled_time: timeLabel(start),
    ...overrides,
  });
}

function post(
  path: string,
  body: unknown,
  options: { cookie?: string | null; origin?: string | null } = {}
) {
  const headers = new Headers({ "content-type": "application/json", host: new URL(SITE).host });

  const cookie = options.cookie === undefined ? `tech_session=${techToken}` : options.cookie;
  if (cookie) headers.set("cookie", cookie);

  const origin = options.origin === undefined ? SITE : options.origin;
  if (origin) headers.set("origin", origin);

  return new Request(`${SITE}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
}

function accept(bookingId: string, body: unknown = {}, options: { cookie?: string | null; origin?: string | null } = {}) {
  return acceptJob(post(`/api/tech/jobs/${bookingId}/accept`, body, options), {
    params: Promise.resolve({ bookingId }),
  });
}

function enRoute(bookingId: string, body: unknown = {}, options: { cookie?: string | null; origin?: string | null } = {}) {
  return goEnRoute(post(`/api/tech/jobs/${bookingId}/en-route`, body, options), {
    params: Promise.resolve({ bookingId }),
  });
}

/* ------------------------------------------------------------------- accept */

describe("POST /api/tech/jobs/[bookingId]/accept", () => {
  test("an anonymous caller is refused before anything is written", async () => {
    const booking = futureBooking();
    const response = await accept(booking.id, {}, { cookie: null });

    expect(response.status).toBe(401);
    expect(db.row("bookings", booking.id)?.assigned_tech_id).toBeNull();
    expect(audits).toHaveLength(0);
  });

  test("a hub cookie from a foreign origin is refused", async () => {
    const booking = futureBooking();
    const response = await accept(booking.id, { techId: TECH_A }, { origin: "https://evil.example" });

    expect(response.status).toBe(403);
    expect(db.row("bookings", booking.id)?.assigned_tech_id).toBeNull();
  });

  test("a technician cannot accept on someone else's behalf", async () => {
    const booking = futureBooking();
    const response = await accept(booking.id, { techId: TECH_B });

    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("only accept jobs for yourself");
    expect(db.row("bookings", booking.id)?.assigned_tech_id).toBeNull();
  });

  test("accepting a job two weeks out records accepted, never en route", async () => {
    const booking = futureBooking();
    const response = await accept(booking.id, { techId: TECH_A });

    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.message).toContain("accepted");
    expect(body.message).not.toContain("You are en route");
    expect(body.booking.assigned_tech_id).toBe(TECH_A);

    const stored = db.row("bookings", booking.id)!;
    expect(stored.assigned_tech_id).toBe(TECH_A);
    expect(stored.status).toBe("confirmed");
    expect(stored.metadata.job_phase).toBe("accepted");
    expect(typeof stored.metadata.accepted_at).toBe("string");
    expect(stored.metadata.en_route_at).toBeUndefined();
  });

  test("the acceptance is audited against the technician who made it", async () => {
    const booking = futureBooking();
    await accept(booking.id, { techId: TECH_A });

    expect(audits).toHaveLength(1);
    expect(audits[0].performedBy).toBe(TECH_A);
    expect(audits[0].entityId).toBe(booking.id);
    expect(audits[0].metadata).toMatchObject({ type: "job_assignment", tech_id: TECH_A });
  });

  test("the job id in the URL wins over an id in the body", async () => {
    const named = futureBooking();
    const smuggled = futureBooking();
    const response = await accept(named.id, { bookingId: smuggled.id, techId: TECH_A });

    expect(response.status).toBe(200);
    expect(db.row("bookings", named.id)?.metadata.job_phase).toBe("accepted");
    expect(db.row("bookings", smuggled.id)?.assigned_tech_id).toBeNull();
    expect(db.row("bookings", smuggled.id)?.metadata.job_phase).toBeUndefined();
  });

  test("a job another technician already claimed answers 409 and stays theirs", async () => {
    const booking = futureBooking({ assigned_tech_id: TECH_B, status: "confirmed" });
    const response = await accept(booking.id, { techId: TECH_A });

    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("already accepted");
    expect(db.row("bookings", booking.id)?.assigned_tech_id).toBe(TECH_B);
    expect(db.row("bookings", booking.id)?.metadata.job_phase).toBeUndefined();
  });

  test("an unknown job answers 404", async () => {
    const response = await accept(crypto.randomUUID(), { techId: TECH_A });
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("Booking not found");
  });
});

/* ----------------------------------------------------------------- en route */

describe("POST /api/tech/jobs/[bookingId]/en-route", () => {
  test("an anonymous caller is refused", async () => {
    const booking = futureBooking({ assigned_tech_id: TECH_A });
    const response = await enRoute(booking.id, {}, { cookie: null });
    expect(response.status).toBe(401);
  });

  test("a job assigned to somebody else is refused", async () => {
    const booking = futureBooking({ assigned_tech_id: TECH_B });
    const response = await enRoute(booking.id);

    expect(response.status).toBe(403);
    expect((await response.json()).error).toContain("not assigned to you");
  });

  test("a job two weeks out refuses to start the drive", async () => {
    const booking = futureBooking({
      assigned_tech_id: TECH_A,
      metadata: { job_minutes: 120, job_phase: "accepted", accepted_at: new Date().toISOString() },
    });
    const response = await enRoute(booking.id);

    expect(response.status).toBe(409);

    const body = await response.json();
    expect(body.error).toContain("Heading out opens");
    expect(typeof body.opensAt).toBe("string");
    expect(new Date(body.opensAt).getTime()).toBeGreaterThan(Date.now());

    const stored = db.row("bookings", booking.id)!;
    expect(stored.metadata.job_phase).toBe("accepted");
    expect(stored.metadata.en_route_at).toBeUndefined();
    expect(db.row("profiles", TECH_A)?.tech_status).toBe("available");
    expect(audits).toHaveLength(0);
  });

  test("a job due now starts the drive and marks the technician en route", async () => {
    const booking = dueNowBooking({
      assigned_tech_id: TECH_A,
      metadata: { job_minutes: 120, job_phase: "accepted", accepted_at: new Date().toISOString() },
    });
    const response = await enRoute(booking.id);

    expect(response.status).toBe(200);

    const stored = db.row("bookings", booking.id)!;
    expect(stored.metadata.job_phase).toBe("en_route");
    expect(typeof stored.metadata.en_route_at).toBe("string");
    expect(stored.metadata.accepted_at).toBeTruthy();
    expect(db.row("profiles", TECH_A)?.tech_status).toBe("en_route");

    expect(audits).toHaveLength(1);
    expect(audits[0].performedBy).toBe(TECH_A);
    expect(audits[0].metadata).toMatchObject({ type: "tech_en_route", tech_id: TECH_A });
  });

  test("a job already on site cannot start the drive again", async () => {
    const booking = dueNowBooking({
      assigned_tech_id: TECH_A,
      metadata: { job_minutes: 120, job_phase: "arrived" },
    });
    const response = await enRoute(booking.id);

    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("already on site");
  });

  test("a job that is no longer waiting to start is refused", async () => {
    const booking = dueNowBooking({ assigned_tech_id: TECH_A, status: "in_progress" });
    const response = await enRoute(booking.id);

    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("no longer waiting");
  });

  test("an unknown job answers 404", async () => {
    const response = await enRoute(crypto.randomUUID());
    expect(response.status).toBe(404);
  });
});
