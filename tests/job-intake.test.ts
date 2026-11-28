import { describe, expect, test } from "bun:test";
import { normalizeJobIntake, normalizeTimeLabel } from "../src/lib/job-intake";

const valid = {
  customerLegalName: "Dana Whitfield",
  customerPreferredName: "Dana",
  customerPhone: "303-555-0101",
  serviceId: "1a642a63-45fe-4de3-bbdd-33726f432c5f",
  vehicleYear: "2020",
  vehicleMake: "Toyota",
  vehicleModel: "Tacoma",
  street: "1600 Broadway",
  city: "Denver",
  state: "CO",
  zipCode: "80202",
  date: "2026-12-05",
  time: "09:00 AM",
  time2: undefined,
  durationMinutes: 90,
  totalAmount: "324.88",
  paidAmount: "100",
  assignmentMode: "auto",
} as any;

describe("time labels", () => {
  test("accepts the formats a human types", () => {
    expect(normalizeTimeLabel("9:00 AM")).toBe("09:00 AM");
    expect(normalizeTimeLabel("09:00")).toBe("09:00 AM");
    expect(normalizeTimeLabel("14:30")).toBe("02:30 PM");
    expect(normalizeTimeLabel("12:00 PM")).toBe("12:00 PM");
    expect(normalizeTimeLabel("12:00 AM")).toBe("12:00 AM");
    expect(normalizeTimeLabel("7pm")).toBe("07:00 PM");
  });

  test("rejects nonsense", () => {
    expect(normalizeTimeLabel("25:00")).toBeNull();
    expect(normalizeTimeLabel("09:75")).toBeNull();
    expect(normalizeTimeLabel("noon")).toBeNull();
    expect(normalizeTimeLabel("")).toBeNull();
  });
});

describe("manual job intake", () => {
  test("accepts a complete job and derives a partial payment", () => {
    const { errors, value } = normalizeJobIntake(valid);
    expect(errors).toEqual([]);
    expect(value?.paymentStatus).toBe("partial");
    expect(value?.paidAmount).toBe(100);
    expect(value?.totalAmount).toBe(324.88);
    expect(value?.time).toBe("09:00 AM");
    expect(value?.durationMinutes).toBe(90);
    expect(new Date(value!.startIso).getHours()).toBe(9);
  });

  test("full payment marks the job paid", () => {
    const { value } = normalizeJobIntake({ ...valid, paidAmount: "324.88" });
    expect(value?.paymentStatus).toBe("paid");
  });

  test("nothing paid means unpaid", () => {
    const { value } = normalizeJobIntake({ ...valid, paidAmount: "0" });
    expect(value?.paymentStatus).toBe("unpaid");
  });

  test("an overpayment is rejected", () => {
    const { errors } = normalizeJobIntake({ ...valid, paidAmount: "999" });
    expect(errors.map((e) => e.field)).toContain("paidAmount");
  });

  test("required fields are reported together", () => {
    const { errors, value } = normalizeJobIntake({});
    const fields = errors.map((e) => e.field);
    expect(fields).toContain("customerLegalName");
    expect(fields).toContain("serviceId");
    expect(fields).toContain("street");
    expect(fields).toContain("city");
    expect(fields).toContain("state");
    expect(fields).toContain("date");
    expect(fields).toContain("time");
    expect(fields).toContain("totalAmount");
    expect(value).toBeNull();
  });

  test("a custom service needs a name and a price", () => {
    const { errors, value } = normalizeJobIntake({
      ...valid,
      serviceId: null,
      customServiceName: "Warranty re-visit",
      customServicePrice: "",
    });
    expect(errors.map((e) => e.field)).toContain("customServicePrice");
    expect(value).toBeNull();

    const ok = normalizeJobIntake({
      ...valid,
      serviceId: null,
      customServiceName: "Warranty re-visit",
      customServicePrice: "75",
      paidAmount: "0",
    });
    expect(ok.errors).toEqual([]);
    expect(ok.value?.customServicePrice).toBe(75);
  });

  test("assignment to a named technician requires that technician", () => {
    const missing = normalizeJobIntake({ ...valid, assignmentMode: "tech", techId: "" });
    expect(missing.errors.map((e) => e.field)).toContain("techId");

    const ok = normalizeJobIntake({
      ...valid,
      assignmentMode: "tech",
      techId: "2b5795bb-f4ce-4606-bfdd-010633de11a8",
    });
    expect(ok.errors).toEqual([]);
    expect(ok.value?.techId).toBe("2b5795bb-f4ce-4606-bfdd-010633de11a8");
  });

  test("unknown modes and methods fall back to safe defaults", () => {
    const { value } = normalizeJobIntake({
      ...valid,
      assignmentMode: "nonsense",
      paymentMethod: "bitcoin",
    });
    expect(value?.assignmentMode).toBe("auto");
    expect(value?.paymentMethod).toBe("arrival");
  });

  test("a bad email is rejected, an absent one is fine", () => {
    expect(
      normalizeJobIntake({ ...valid, customerEmail: "not-an-email" }).errors.map((e) => e.field)
    ).toContain("customerEmail");
    expect(normalizeJobIntake({ ...valid, customerEmail: "" }).errors).toEqual([]);
  });

  test("duration falls back to two hours when missing or too small", () => {
    expect(normalizeJobIntake({ ...valid, durationMinutes: "" }).value?.durationMinutes).toBe(120);
    expect(normalizeJobIntake({ ...valid, durationMinutes: 5 }).value?.durationMinutes).toBe(120);
  });

  test("amounts are rounded to cents", () => {
    const { value } = normalizeJobIntake({ ...valid, totalAmount: 99.999 });
    expect(value?.totalAmount).toBe(100);
  });
});
