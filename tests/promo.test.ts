import { describe, expect, test } from "bun:test";
import {
  birthdayWindow,
  buildBirthdayCode,
  computePromoDiscount,
  normalizePromoCode,
  promoRefusalReason,
  type PromoCode,
} from "../src/lib/promo";

const basePromo = {
  active: true,
  starts_at: "2026-01-01T00:00:00.000Z",
  ends_at: null,
  min_subtotal: 0,
  max_redemptions: null,
  per_customer_limit: 1,
  customer_id: null,
  email: null,
} as Pick<
  PromoCode,
  | "active"
  | "starts_at"
  | "ends_at"
  | "min_subtotal"
  | "max_redemptions"
  | "per_customer_limit"
  | "customer_id"
  | "email"
>;

const now = new Date("2026-06-15T12:00:00.000Z");

describe("promo codes", () => {
  test("percent discounts only touch the product subtotal", () => {
    expect(computePromoDiscount({ kind: "percent", value: 10 }, 144.99)).toBe(14.5);
    expect(computePromoDiscount({ kind: "fixed", value: 25 }, 144.99)).toBe(25);
  });

  test("a discount never exceeds the subtotal", () => {
    expect(computePromoDiscount({ kind: "fixed", value: 50 }, 20)).toBe(20);
    expect(computePromoDiscount({ kind: "percent", value: 100 }, 0)).toBe(0);
  });

  test("codes normalize to the stored upper-case form", () => {
    expect(normalizePromoCode(" bday-2026-ab12cd ")).toBe("BDAY-2026-AB12CD");
    expect(normalizePromoCode("save 10%")).toBe("SAVE10");
  });

  test("inactive and expired codes are refused", () => {
    expect(
      promoRefusalReason({ ...basePromo, active: false }, { now, productSubtotal: 100 })
    ).toContain("no longer active");
    expect(
      promoRefusalReason(
        { ...basePromo, ends_at: "2026-06-01T00:00:00.000Z" },
        { now, productSubtotal: 100 }
      )
    ).toContain("expired");
  });

  test("minimum subtotal and redemption limits are enforced", () => {
    expect(
      promoRefusalReason({ ...basePromo, min_subtotal: 200 }, { now, productSubtotal: 150 })
    ).toContain("at least $200.00");
    expect(
      promoRefusalReason(
        { ...basePromo, max_redemptions: 5 },
        { now, productSubtotal: 150, totalRedemptions: 5 }
      )
    ).toContain("fully redeemed");
    expect(
      promoRefusalReason(
        { ...basePromo, per_customer_limit: 1 },
        { now, productSubtotal: 150, customerRedemptions: 1 }
      )
    ).toContain("already used");
  });

  test("a personal code only works for its account and email", () => {
    const personal = { ...basePromo, customer_id: "user-1", email: "dana@example.com" };
    expect(
      promoRefusalReason(personal, { now, productSubtotal: 100, userId: "user-2", email: "dana@example.com" })
    ).toContain("different account");
    expect(
      promoRefusalReason(personal, { now, productSubtotal: 100, userId: "user-1", email: "other@example.com" })
    ).toContain("different email");
    expect(
      promoRefusalReason(personal, { now, productSubtotal: 100, userId: "user-1", email: "DANA@example.com" })
    ).toBeNull();
  });
});

describe("birthday window", () => {
  test("opens two months before the birthday and runs six months", () => {
    const window = birthdayWindow("1990-08-20", new Date("2026-06-25T12:00:00.000Z"));
    expect(window).not.toBeNull();
    expect(window!.start.toISOString().slice(0, 10)).toBe("2026-06-20");
    expect(window!.end.toISOString().slice(0, 10)).toBe("2026-12-20");
    expect(window!.year).toBe(2026);
  });

  test("is closed before the opening date", () => {
    expect(birthdayWindow("1990-12-24", now)).toBeNull();
  });

  test("still covers the months after the birthday", () => {
    const window = birthdayWindow("1990-08-20", new Date("2026-11-01T12:00:00.000Z"));
    expect(window!.year).toBe(2026);
  });

  test("rolls into next year's window late in December", () => {
    // January birthday: the 2027 gift opens in November 2026, so a December run
    // issues it against the 2027 birthday year.
    const window = birthdayWindow("1990-01-15", new Date("2026-12-30T12:00:00.000Z"));
    expect(window!.year).toBe(2027);
  });

  test("codes carry the year and a short random suffix", () => {
    expect(buildBirthdayCode(2026, "ab12cd")).toBe("BDAY-2026-AB12CD");
  });
});
