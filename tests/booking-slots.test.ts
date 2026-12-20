import { describe, expect, test } from "bun:test";
import { ScratchSupabase } from "./helpers/scratch-supabase";
import {
  findBookingSlotConflict,
  getAvailableSlotsForDate,
  isBookingSlotBlocking,
  parseSlotWindow,
  slotWindowsOverlap,
} from "../src/lib/availability-server";

const NOW = new Date("2026-12-20T18:00:00.000Z");

describe("booking slot rules", () => {
  test("a confirmed deposit blocks its full window", () => {
    expect(
      isBookingSlotBlocking(
        {
          status: "confirmed",
          payment_status: "partial",
          scheduled_time: "10:00 AM - 11:00 AM",
        },
        NOW
      )
    ).toBe(true);
  });

  test("a cancelled or completed job does not block", () => {
    expect(
      isBookingSlotBlocking(
        { status: "cancelled", payment_status: "paid", scheduled_time: "10:00 AM - 11:00 AM" },
        NOW
      )
    ).toBe(false);
    expect(
      isBookingSlotBlocking(
        { status: "completed", payment_status: "paid", scheduled_time: "10:00 AM - 11:00 AM" },
        NOW
      )
    ).toBe(false);
  });

  test("only an unexpired checkout hold blocks a pending booking", () => {
    expect(
      isBookingSlotBlocking(
        {
          status: "pending",
          payment_status: "unpaid",
          expires_at: "2026-12-20T18:30:00.000Z",
          scheduled_time: "10:00 AM - 11:00 AM",
        },
        NOW
      )
    ).toBe(true);
    expect(
      isBookingSlotBlocking(
        {
          status: "pending",
          payment_status: "unpaid",
          expires_at: "2026-12-20T17:59:00.000Z",
          scheduled_time: "10:00 AM - 11:00 AM",
        },
        NOW
      )
    ).toBe(false);
  });

  test("legacy and current time labels overlap correctly", () => {
    expect(
      slotWindowsOverlap(
        parseSlotWindow("9:00 AM - 11:00 AM")!,
        parseSlotWindow("10:00 AM - 11:00 AM")!
      )
    ).toBe(true);
    expect(
      slotWindowsOverlap(
        parseSlotWindow("09:00 AM - 10:00 AM")!,
        parseSlotWindow("10:00 AM - 11:00 AM")!
      )
    ).toBe(false);
  });
});

describe("server slot checks", () => {
  test("a new booking cannot take a slot held by another confirmed job", async () => {
    const db = new ScratchSupabase();
    db.seed("bookings", [
      {
        id: "existing",
        status: "confirmed",
        payment_status: "partial",
        booking_date: "2026-12-27T00:00:00.000Z",
        scheduled_time: "10:00 AM - 11:00 AM",
      },
    ]);

    const result = await findBookingSlotConflict(db, {
      bookingDate: "2026-12-27T00:00:00.000Z",
      scheduledTime: "10:00 AM - 11:00 AM",
    });

    expect(result).toEqual({ conflict: true, error: null });
  });

  test("a booking can save its own current slot without conflicting with itself", async () => {
    const db = new ScratchSupabase();
    db.seed("bookings", [
      {
        id: "existing",
        status: "confirmed",
        payment_status: "paid",
        booking_date: "2026-12-27T00:00:00.000Z",
        scheduled_time: "10:00 AM - 11:00 AM",
      },
    ]);

    const result = await findBookingSlotConflict(db, {
      bookingDate: "2026-12-27T00:00:00.000Z",
      scheduledTime: "10:00 AM - 11:00 AM",
      excludeBookingId: "existing",
    });

    expect(result).toEqual({ conflict: false, error: null });
  });

  test("availability hides booked slots and keeps free slots open", async () => {
    const db = new ScratchSupabase();
    db.seed("availability_settings", [
      {
        id: "sun",
        day_of_week: 0,
        start_time: "08:00:00",
        end_time: "11:00:00",
        slot_duration_minutes: 60,
        is_active: true,
      },
    ]);
    db.seed("bookings", [
      {
        id: "booked",
        status: "confirmed",
        payment_status: "partial",
        booking_date: "2026-12-27T09:00:00.000Z",
        scheduled_time: "09:00 AM - 10:00 AM",
      },
    ]);

    const slots = await getAvailableSlotsForDate(db, "2026-12-27", NOW);

    expect(slots).toEqual([
      { time: "08:00 AM - 09:00 AM", available: true },
      { time: "09:00 AM - 10:00 AM", available: false },
      { time: "10:00 AM - 11:00 AM", available: true },
    ]);
  });
});
