import { describe, expect, test } from "bun:test";
import { generateGuestCode, hashGuestCode, normalizeBookingNumber } from "../src/lib/guest-access";

// Hashing reads the signing secret; tests run without one configured.
process.env.BOOKING_ACCESS_SECRET ||= "test-signing-secret";

describe("normalizeBookingNumber", () => {
  test("strips punctuation and upper-cases", () => {
    expect(normalizeBookingNumber(" 3f2a-9c1b ")).toBe("3F2A9C1B");
  });

  test("keeps at most eight characters", () => {
    expect(normalizeBookingNumber("3f2a9c1bffff-1234")).toBe("3F2A9C1B");
  });

  test("treats missing values as empty", () => {
    expect(normalizeBookingNumber(null)).toBe("");
    expect(normalizeBookingNumber(undefined)).toBe("");
  });
});

describe("generateGuestCode", () => {
  test("is exactly eight digits, zero-padded", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(generateGuestCode()).toMatch(/^\d{8}$/);
    }
  });

  test("does not repeat itself", () => {
    const codes = new Set(Array.from({ length: 20 }, () => generateGuestCode()));
    expect(codes.size).toBeGreaterThan(15);
  });
});

describe("hashGuestCode", () => {
  test("is stable for the same booking and code", async () => {
    const first = await hashGuestCode("booking-1", "12345678");
    const second = await hashGuestCode("booking-1", "12345678");
    expect(first).toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test("changes with the code or the booking", async () => {
    const base = await hashGuestCode("booking-1", "12345678");
    expect(await hashGuestCode("booking-1", "12345679")).not.toBe(base);
    expect(await hashGuestCode("booking-2", "12345678")).not.toBe(base);
  });
});
