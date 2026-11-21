import { describe, expect, test } from "bun:test";
import { claimableGuestOrderIds, normalizeEmail } from "../src/lib/claim-orders";

describe("normalizeEmail", () => {
  test("trims and lower-cases", () => {
    expect(normalizeEmail("  Guest@Example.COM ")).toBe("guest@example.com");
  });

  test("treats missing values as empty", () => {
    expect(normalizeEmail(null)).toBe("");
    expect(normalizeEmail(undefined)).toBe("");
  });
});

describe("claimableGuestOrderIds", () => {
  const rows = [
    { id: "b1", user_id: null, customer_email: "Guest@Example.com" },
    { id: "b2", user_id: null, customer_email: " guest@example.com " },
    { id: "b3", user_id: "user-1", customer_email: "guest@example.com" },
    { id: "b4", user_id: null, customer_email: "someone@example.com" },
    { id: "b5", user_id: null, customer_email: null },
  ];

  test("claims only unowned orders with the verified address", () => {
    expect(claimableGuestOrderIds(rows, "guest@example.com")).toEqual(["b1", "b2"]);
  });

  test("ignores case and surrounding whitespace on both sides", () => {
    expect(claimableGuestOrderIds(rows, " GUEST@EXAMPLE.COM ")).toEqual(["b1", "b2"]);
  });

  test("never takes an order that already has an owner", () => {
    expect(claimableGuestOrderIds(rows, "guest@example.com")).not.toContain("b3");
  });

  test("does not treat SQL wildcards in the address as patterns", () => {
    const wildcardRows = [
      { id: "w1", user_id: null, customer_email: "first_last@example.com" },
      { id: "w2", user_id: null, customer_email: "firstXlast@example.com" },
      { id: "w3", user_id: null, customer_email: "first%last@example.com" },
    ];

    expect(claimableGuestOrderIds(wildcardRows, "first_last@example.com")).toEqual(["w1"]);
    expect(claimableGuestOrderIds(wildcardRows, "firstXlast@example.com")).toEqual(["w2"]);
  });

  test("claims nothing without a verified email", () => {
    expect(claimableGuestOrderIds(rows, "")).toEqual([]);
  });
});
