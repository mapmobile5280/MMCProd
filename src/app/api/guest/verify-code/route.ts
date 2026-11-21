import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { createBookingToken } from "@/lib/booking-access";
import {
  AMBIGUOUS_BOOKING_NUMBER,
  GUEST_CODE_MAX_ATTEMPTS,
  GUEST_TOKEN_TTL_SECONDS,
  hashGuestCode,
  normalizeBookingNumber,
  resolveBookingNumberMatch,
} from "@/lib/guest-access";

const INVALID = { error: "That booking number and code do not match" };

/**
 * Verifies an emailed code and hands back a signed tracking token.
 *
 * The code is compared by hash, marked consumed on success, and abandoned after
 * a handful of wrong guesses so the 8 digits cannot be brute-forced.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const bookingNumber = normalizeBookingNumber(body?.bookingNumber);
    const code = String(body?.code ?? "").replace(/\D/g, "").slice(0, 8);

    if (bookingNumber.length < 6 || code.length !== 8) {
      return NextResponse.json(INVALID, { status: 400 });
    }

    const limit = await checkRateLimit(`guest-verify:${bookingNumber}`, 10, 10 * 60 * 1000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many attempts. Try again in a few minutes." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
      );
    }

    const { data, error } = await supabaseAdmin.rpc("find_bookings_by_number", {
      p_number: bookingNumber,
    });

    if (error) {
      console.error("guest verify lookup error:", error);
      return NextResponse.json(INVALID, { status: 400 });
    }

    const { booking, ambiguous } = resolveBookingNumberMatch(Array.isArray(data) ? data : []);

    if (ambiguous) {
      return NextResponse.json({ error: AMBIGUOUS_BOOKING_NUMBER }, { status: 409 });
    }

    if (!booking) return NextResponse.json(INVALID, { status: 400 });

    const { data: record } = await supabaseAdmin
      .from("guest_access_codes")
      .select("id, code_hash, attempts, expires_at, consumed_at")
      .eq("booking_id", booking.id)
      .is("consumed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!record || record.consumed_at) return NextResponse.json(INVALID, { status: 400 });

    if (new Date(record.expires_at).getTime() < Date.now()) {
      return NextResponse.json(
        { error: "That code has expired. Request a new one." },
        { status: 400 }
      );
    }

    if (Number(record.attempts || 0) >= GUEST_CODE_MAX_ATTEMPTS) {
      return NextResponse.json(
        { error: "Too many wrong codes for this order. Request a new one." },
        { status: 429 }
      );
    }

    const provided = await hashGuestCode(booking.id, code);
    if (provided !== record.code_hash) {
      await supabaseAdmin
        .from("guest_access_codes")
        .update({ attempts: Number(record.attempts || 0) + 1 })
        .eq("id", record.id);
      return NextResponse.json(INVALID, { status: 400 });
    }

    const { error: consumeError } = await supabaseAdmin
      .from("guest_access_codes")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", record.id)
      .is("consumed_at", null);

    if (consumeError) {
      console.error("guest verify consume error:", consumeError);
      return NextResponse.json({ error: "Could not complete sign-in" }, { status: 500 });
    }

    const token = await createBookingToken(booking.id, GUEST_TOKEN_TTL_SECONDS);

    return NextResponse.json({ bookingId: booking.id, token });
  } catch (error) {
    console.error("guest verify-code error:", error);
    return NextResponse.json({ error: "Could not verify that code" }, { status: 500 });
  }
}
