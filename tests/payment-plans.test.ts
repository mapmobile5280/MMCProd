import { describe, expect, test } from "bun:test";
import {
  ARRIVAL_FEE,
  arrivalDue,
  balanceAfterDeposit,
  billablePaidAmount,
  depositDue,
  depositFor,
  planAmountDue,
  round2,
} from "../src/lib/payment-plans";

describe("payment plans", () => {
  test("deposit is 30% of the total, rounded to cents", () => {
    expect(depositFor(1000)).toBe(300);
    expect(depositFor(333.33)).toBe(100);
    expect(depositFor(0)).toBe(0);
    expect(depositFor(-50)).toBe(0);
  });

  test("deposit already paid is not charged twice", () => {
    expect(depositDue(1000, 0)).toBe(300);
    expect(depositDue(1000, 300)).toBe(0);
    expect(depositDue(1000, 150)).toBe(150);
  });

  test("pay on arrival adds the fee on top of the deposit", () => {
    expect(arrivalDue(1000)).toBe(300 + ARRIVAL_FEE);
    expect(arrivalDue(1000, 300)).toBe(ARRIVAL_FEE);
  });

  test("the balance is what is left after the down payment", () => {
    expect(balanceAfterDeposit(1000)).toBe(700);
    // $100 already paid reduces what is still owed on the deposit, not the
    // balance itself: total - paid - remaining deposit = 1000 - 100 - 200.
    expect(balanceAfterDeposit(1000, 100)).toBe(700);
    expect(balanceAfterDeposit(1000, 300)).toBe(700);
  });

  test("full, deposit, arrival and partial agree with their helpers", () => {
    expect(planAmountDue("full", 1000)).toBe(1000);
    expect(planAmountDue("deposit", 1000)).toBe(300);
    expect(planAmountDue("arrival", 1000)).toBe(310);
    expect(planAmountDue("partial", 1000, 125.5)).toBe(125.5);
    expect(planAmountDue("partial", 1000, -5)).toBe(0);
  });

  test("ledger totals skip fees that are not credited to the booking", () => {
    const rows = [
      { amount: 300, payment_type: "deposit" },
      { amount: 10, payment_type: "arrival_fee" },
      { amount: 200, payment_type: "partial" },
      { amount: 25, payment_type: "restocking_fee" },
    ];
    expect(billablePaidAmount(rows)).toBe(500);
    expect(billablePaidAmount(null)).toBe(0);
  });

  test("round2 keeps cents exact", () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(2.005)).toBe(2.01);
  });
});
