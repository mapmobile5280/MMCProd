import { describe, expect, test } from "bun:test";
import {
  createBookingToken,
  isFreshBooking,
  isLegacyBooking,
  verifyBookingToken,
} from "../src/lib/booking-access";

process.env.BOOKING_ACCESS_SECRET = "test-secret-do-not-use";

const BOOKING = "11111111-2222-3333-4444-555555555555";

describe("booking access tokens", () => {
  test("a token verifies for the booking it was issued for", async () => {
    const token = await createBookingToken(BOOKING);
    expect(await verifyBookingToken(BOOKING, token)).toBe(true);
  });

  test("a token does not verify for another booking", async () => {
    const token = await createBookingToken(BOOKING);
    expect(await verifyBookingToken("99999999-2222-3333-4444-555555555555", token)).toBe(false);
  });

  test("tampering with the expiry invalidates the signature", async () => {
    const token = await createBookingToken(BOOKING);
    const [expiry, signature] = token.split(".");
    const bumped = `${Number(expiry) + 3600}.${signature}`;
    expect(await verifyBookingToken(BOOKING, bumped)).toBe(false);
  });

  test("expired, malformed and empty tokens fail closed", async () => {
    const expired = await createBookingToken(BOOKING, -10);
    expect(await verifyBookingToken(BOOKING, expired)).toBe(false);
    expect(await verifyBookingToken(BOOKING, "nonsense")).toBe(false);
    expect(await verifyBookingToken(BOOKING, "")).toBe(false);
    expect(await verifyBookingToken(BOOKING, null)).toBe(false);
  });

  test("fresh bookings can pay straight from the checkout page", () => {
    expect(isFreshBooking(new Date().toISOString())).toBe(true);
    expect(isFreshBooking(new Date(Date.now() - 31 * 60 * 1000).toISOString())).toBe(false);
    expect(isFreshBooking(null)).toBe(false);
  });

  test("bookings from before tokens existed are still honoured", () => {
    expect(isLegacyBooking("2026-11-01T12:00:00Z")).toBe(true);
    expect(isLegacyBooking(new Date().toISOString())).toBe(false);
  });
});
