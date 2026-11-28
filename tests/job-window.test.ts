import { describe, expect, test } from "bun:test";
import { canGoEnRoute, routeWindow } from "../src/lib/job-window";

const at = (date: string, time: string) => routeWindow(date, time)!;

describe("route window", () => {
  test("opens two hours before a daytime job, same day", () => {
    const window = at("2026-12-20", "09:00 AM");
    expect(window.start.getHours()).toBe(9);
    expect(window.opensAt.getHours()).toBe(7);
    expect(window.opensAt.getDate()).toBe(20);
    expect(window.end.getHours()).toBe(11);
  });

  test("never opens the night before an early job", () => {
    const window = at("2026-12-20", "01:00 AM");
    expect(window.opensAt.getHours()).toBe(0);
    expect(window.opensAt.getDate()).toBe(20);
  });

  test("an unusable time becomes an all-day job; a bad date has no window", () => {
    const allDay = routeWindow("2026-12-20", "TBD")!;
    expect(allDay.opensAt.getDate()).toBe(20);
    expect(allDay.opensAt.getHours()).toBe(0);
    expect(routeWindow("not-a-date", "09:00 AM")).toBeNull();
  });

  test("24-hour times are understood", () => {
    const window = routeWindow("2026-12-20", "14:30")!;
    expect(window.start.getHours()).toBe(14);
    expect(window.start.getMinutes()).toBe(30);
  });

  test("duration stretches the expected finish", () => {
    expect(routeWindow("2026-12-20", "09:00 AM", 180)!.end.getHours()).toBe(12);
  });
});

describe("heading out", () => {
  test("a job two weeks out cannot start a route today", () => {
    const window = at("2026-12-20", "09:00 AM");
    const now = new Date(window.start.getTime() - 14 * 24 * 60 * 60_000);
    const decision = canGoEnRoute(now, "2026-12-20", "09:00 AM");
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("Dec 20");
  });

  test("the day before still waits for the day itself", () => {
    const window = at("2026-12-20", "09:00 AM");
    const now = new Date(window.start.getTime() - 12 * 60 * 60_000); // 9pm the night before
    expect(canGoEnRoute(now, "2026-12-20", "09:00 AM").allowed).toBe(false);
  });

  test("inside the two-hour lead it is allowed", () => {
    const window = at("2026-12-20", "09:00 AM");
    const now = new Date(window.start.getTime() - 90 * 60_000);
    expect(canGoEnRoute(now, "2026-12-20", "09:00 AM").allowed).toBe(true);
  });

  test("exactly at the opening minute it is allowed", () => {
    const window = at("2026-12-20", "09:00 AM");
    expect(canGoEnRoute(window.opensAt, "2026-12-20", "09:00 AM").allowed).toBe(true);
  });

  test("one minute early is refused", () => {
    const window = at("2026-12-20", "09:00 AM");
    const now = new Date(window.opensAt.getTime() - 60_000);
    expect(canGoEnRoute(now, "2026-12-20", "09:00 AM").allowed).toBe(false);
  });

  test("running late is still allowed", () => {
    const window = at("2026-12-20", "09:00 AM");
    const now = new Date(window.end.getTime() + 2 * 60 * 60_000);
    expect(canGoEnRoute(now, "2026-12-20", "09:00 AM").allowed).toBe(true);
  });

  test("an all-day job opens on its own day, not before", () => {
    const window = routeWindow("2026-12-20", "TBD")!;
    const nightBefore = new Date(window.opensAt.getTime() - 60 * 60_000);
    expect(canGoEnRoute(nightBefore, "2026-12-20", "TBD").allowed).toBe(false);
    expect(canGoEnRoute(new Date(window.opensAt.getTime() + 60_000), "2026-12-20", "TBD").allowed).toBe(true);
  });

  test("an unusable date is refused with a reason", () => {
    const decision = canGoEnRoute(new Date(), "not-a-date", "09:00 AM");
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("no usable date");
  });
});
