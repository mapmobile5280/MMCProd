import { describe, expect, test } from "bun:test";
import {
  AUTO_ASSIGN_HORIZON_MS,
  SAME_DAY_CHOICE_MS,
  bookingWindow,
  decideDispatchAction,
  distanceMiles,
  rankEligibleTechs,
  sameLocalDay,
  scheduledStart,
  windowsOverlap,
} from "../src/lib/auto-dispatch";

/** Builds a booking date string for a given local date and time offset. */
function localIso(year: number, month: number, day: number, hour = 0, minute = 0) {
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

describe("scheduled start", () => {
  test("merges the clock time into the booking date", () => {
    const start = scheduledStart(localIso(2026, 12, 3), "09:30 AM");
    expect(start.getHours()).toBe(9);
    expect(start.getMinutes()).toBe(30);
    expect(start.getDate()).toBe(3);
  });

  test("handles noon and midnight correctly", () => {
    expect(scheduledStart(localIso(2026, 12, 3), "12:00 PM").getHours()).toBe(12);
    expect(scheduledStart(localIso(2026, 12, 3), "12:00 AM").getHours()).toBe(0);
    expect(scheduledStart(localIso(2026, 12, 3), "01:00 PM").getHours()).toBe(13);
  });

  test("falls back to the booking date when no window is set", () => {
    const date = localIso(2026, 12, 3, 15);
    expect(scheduledStart(date, null).getTime()).toBe(new Date(date).getTime());
    expect(scheduledStart(date, "not a time").getTime()).toBe(new Date(date).getTime());
  });
});

describe("window overlap", () => {
  const window = (startHour: number, endHour: number) => ({
    start: new Date(2026, 11, 3, startHour),
    end: new Date(2026, 11, 3, endHour),
  });

  test("detects a genuine clash", () => {
    expect(windowsOverlap(window(10, 12), window(11, 13))).toBe(true);
    expect(windowsOverlap(window(10, 12), window(9, 11))).toBe(true);
  });

  test("back-to-back jobs do not clash", () => {
    expect(windowsOverlap(window(10, 12), window(12, 14))).toBe(false);
    expect(windowsOverlap(window(13, 15), window(10, 12))).toBe(false);
  });
});

describe("dispatch decision", () => {
  const now = new Date(2026, 11, 3, 8, 0);

  test("jobs more than 24h out stay on the open board", () => {
    const decision = decideDispatchAction({
      booking: { booking_date: localIso(2026, 12, 5), scheduled_time: "09:00 AM" },
      now,
    });
    expect(decision.action).toBe("skip");
    expect(decision.reason).toBe("beyond_24h");
  });

  test("tomorrow's job inside 24h is assigned without waiting", () => {
    const decision = decideDispatchAction({
      booking: { booking_date: localIso(2026, 12, 4), scheduled_time: "07:00 AM" },
      now,
    });
    expect(decision.action).toBe("auto_assign");
    expect(decision.reason).toBe("next_day_inside_24h");
  });

  test("a same-day job is offered first", () => {
    const decision = decideDispatchAction({
      booking: { booking_date: localIso(2026, 12, 3), scheduled_time: "05:00 PM" },
      now,
    });
    expect(decision.action).toBe("offer");
  });

  test("the 30-minute choice window is respected, then it is pushed", () => {
    const booking = { booking_date: localIso(2026, 12, 3), scheduled_time: "05:00 PM" };

    const open = decideDispatchAction({
      booking,
      now,
      offeredAt: new Date(now.getTime() - (SAME_DAY_CHOICE_MS - 60_000)),
    });
    expect(open.action).toBe("skip");
    expect(open.reason).toBe("offer_window_open");

    const expired = decideDispatchAction({
      booking,
      now,
      offeredAt: new Date(now.getTime() - (SAME_DAY_CHOICE_MS + 60_000)),
    });
    expect(expired.action).toBe("auto_assign");
    expect(expired.reason).toBe("same_day_offer_expired");
  });

  test("already assigned jobs and started windows are left alone", () => {
    expect(
      decideDispatchAction({
        booking: { booking_date: localIso(2026, 12, 3), scheduled_time: "05:00 PM", assignedTechId: "t1" },
        now,
      }).reason
    ).toBe("already_assigned");

    expect(
      decideDispatchAction({
        booking: { booking_date: localIso(2026, 12, 3), scheduled_time: "07:00 AM" },
        now,
      }).reason
    ).toBe("window_started");
  });

  test("the horizon is exactly 24 hours", () => {
    const start = new Date(now.getTime() + AUTO_ASSIGN_HORIZON_MS + 60_000);
    expect(
      decideDispatchAction({
        booking: { booking_date: start.toISOString(), scheduled_time: null },
        now,
      }).action
    ).toBe("skip");
  });
});

describe("candidate ranking", () => {
  const booking = {
    id: "target",
    booking_date: localIso(2026, 12, 3),
    scheduled_time: "02:00 PM",
    latitude: 39.9547,
    longitude: -105.0417,
  };

  test("picks the nearest free technician", () => {
    const { eligible, rejected } = rankEligibleTechs({
      booking,
      candidates: [
        { id: "far", latitude: 40.2, longitude: -105.0, bookings: [] },
        { id: "near", latitude: 39.956, longitude: -105.042, bookings: [] },
      ],
    });
    expect(eligible.map((e) => e.techId)).toEqual(["near", "far"]);
    expect(rejected).toHaveLength(0);
    expect(eligible[0].distanceMiles).toBeLessThan(1);
  });

  test("rejects a technician with an overlapping job", () => {
    const { eligible, rejected } = rankEligibleTechs({
      booking,
      candidates: [
        {
          id: "busy",
          latitude: 39.95,
          longitude: -105.04,
          bookings: [{ id: "other", booking_date: localIso(2026, 12, 3), scheduled_time: "01:00 PM" }],
        },
      ],
    });
    expect(eligible).toHaveLength(0);
    expect(rejected[0]).toEqual({ techId: "busy", reason: "overlapping_job" });
  });

  test("allows a technician finishing within the hour before", () => {
    const { eligible } = rankEligibleTechs({
      booking,
      candidates: [
        {
          id: "earlier",
          latitude: 39.95,
          longitude: -105.04,
          bookings: [{ id: "prev", booking_date: localIso(2026, 12, 3), scheduled_time: "11:00 AM" }],
        },
      ],
    });
    expect(eligible).toHaveLength(1);
    expect(eligible[0].reason).toBe("after_previous_job");
  });

  test("rejects a technician whose previous job ends more than an hour before", () => {
    const { eligible, rejected } = rankEligibleTechs({
      booking,
      candidates: [
        {
          id: "early",
          latitude: 39.95,
          longitude: -105.04,
          bookings: [{ id: "prev", booking_date: localIso(2026, 12, 3), scheduled_time: "09:00 AM" }],
        },
      ],
    });
    expect(eligible).toHaveLength(0);
    expect(rejected[0].reason).toBe("gap_over_one_hour");
  });

  test("technicians without a position rank after those with one", () => {
    const { eligible } = rankEligibleTechs({
      booking,
      candidates: [
        { id: "no-position", latitude: null, longitude: null, bookings: [] },
        { id: "positioned", latitude: 39.96, longitude: -105.05, bookings: [] },
      ],
    });
    expect(eligible.map((e) => e.techId)).toEqual(["positioned", "no-position"]);
    expect(eligible[1].distanceMiles).toBeNull();
  });
});

describe("helpers", () => {
  test("distance is zero for the same point and sane between two cities", () => {
    expect(distanceMiles(39.95, -105.04, 39.95, -105.04)).toBe(0);
    expect(distanceMiles(39.7392, -104.9903, 39.9547, -105.0417)).toBeGreaterThan(10);
    expect(distanceMiles(39.7392, -104.9903, 39.9547, -105.0417)).toBeLessThan(20);
  });

  test("sameLocalDay compares calendar days, not instants", () => {
    expect(sameLocalDay(new Date(2026, 11, 3, 1), new Date(2026, 11, 3, 23))).toBe(true);
    expect(sameLocalDay(new Date(2026, 11, 3, 23), new Date(2026, 11, 4, 0))).toBe(false);
  });
});
