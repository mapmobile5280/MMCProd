import { describe, expect, test } from "bun:test";
import { resolveBookingNumberMatch } from "../src/lib/guest-access";

describe("resolveBookingNumberMatch", () => {
  test("accepts the single matching order", () => {
    const result = resolveBookingNumberMatch([{ id: "a" }]);
    expect(result).toEqual({ booking: { id: "a" }, ambiguous: false });
  });

  test("refuses two orders that share the prefix instead of picking one", () => {
    const result = resolveBookingNumberMatch([{ id: "a" }, { id: "b" }]);
    expect(result.booking).toBeNull();
    expect(result.ambiguous).toBe(true);
  });

  test("treats no match as simply not found", () => {
    expect(resolveBookingNumberMatch([])).toEqual({ booking: null, ambiguous: false });
    expect(resolveBookingNumberMatch(null)).toEqual({ booking: null, ambiguous: false });
  });
});
