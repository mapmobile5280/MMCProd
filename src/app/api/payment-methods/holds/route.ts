import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isOutsideCancellationWindow, releaseCardHoldsForBooking } from "@/lib/card-on-file";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function getUser(request: NextRequest) {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabase.auth.getUser(header.slice(7).trim());
  return data?.user ?? null;
}

/**
 * Voids the customer's own $20 card hold after they change an appointment.
 *
 * The hold only covers a cancellation or reschedule inside 24 hours of the
 * appointment. Anything with more notice, or a finished job, leaves the hold
 * with nothing to pay for, so it is released here.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const bookingId = String(body?.bookingId || "");
    if (!bookingId) return NextResponse.json({ error: "Booking id required" }, { status: 400 });

    const { data: booking, error } = await supabase
      .from("bookings")
      .select("id, user_id, status, booking_date, scheduled_time, metadata")
      .eq("id", bookingId)
      .maybeSingle();

    if (error || !booking || booking.user_id !== user.id) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    const metadata = (booking.metadata || {}) as Record<string, unknown>;
    if (metadata.restocking_fee_payment_intent_id) {
      return NextResponse.json({ voided: false, reason: "fee_charged" });
    }

    if (!isOutsideCancellationWindow(booking.booking_date, booking.scheduled_time)) {
      return NextResponse.json({ voided: false, reason: "inside_24_hours" });
    }

    const { released } = await releaseCardHoldsForBooking(bookingId, "customer_changed_appointment");

    return NextResponse.json({ voided: released > 0, released });
  } catch (error) {
    console.error("Card hold void error:", error);
    return NextResponse.json({ error: "Could not update the card hold" }, { status: 500 });
  }
}
