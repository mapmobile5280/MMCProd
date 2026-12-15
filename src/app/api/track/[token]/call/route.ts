import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { bookingByTrackingToken } from "@/lib/tracking-token";
import { isDemoBooking } from "@/lib/seeded-jobs";
import { radioChannelFor, radioIsArchived } from "@/lib/job-radio";

/**
 * Internet-call channel for the public tracking link.
 *
 * The unguessable token in the path is the credential, so the person watching
 * the link can call the technician without an account. Demo bookings have no
 * real drive, so they get the same "not valid" answer as the rest of the link.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const match = await bookingByTrackingToken(token);
  if (!match) {
    return NextResponse.json({ error: "This tracking link is not valid." }, { status: 404 });
  }

  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("id, assigned_tech_id, status, metadata, latitude, longitude")
    .eq("id", match.id)
    .maybeSingle();

  if (!booking || isDemoBooking(booking)) {
    return NextResponse.json({ error: "This tracking link is not valid." }, { status: 404 });
  }

  if (!booking.assigned_tech_id) {
    return NextResponse.json(
      { error: "No technician is on the way yet. The call opens when one is." },
      { status: 409 }
    );
  }

  const { data: fix } = await supabaseAdmin
    .from("tech_locations")
    .select("latitude, longitude, booking_id")
    .eq("tech_id", booking.assigned_tech_id)
    .maybeSingle();

  const archived = radioIsArchived({
    phase: ((booking.metadata || {}) as Record<string, unknown>).job_phase as string | null | undefined,
    status: booking.status,
    bookingId: booking.id,
    destination: { latitude: booking.latitude, longitude: booking.longitude },
    fix,
  });

  if (archived) {
    return NextResponse.json(
      { error: "The technician has arrived. The call is now closed.", archived: true },
      { status: 409 }
    );
  }

  return NextResponse.json(
    { channel: radioChannelFor(booking.id), role: "customer" },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * Record a missed internet call in the job chat.
 *
 * The public link has no session, so the token is the credential. The row is
 * written as the customer, which is who the link belongs to. The chat is the
 * only place a missed call survives; the call itself is live only.
 */
export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const match = await bookingByTrackingToken(token);
  if (!match) {
    return NextResponse.json({ error: "This tracking link is not valid." }, { status: 404 });
  }

  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("id, assigned_tech_id, status, metadata, latitude, longitude")
    .eq("id", match.id)
    .maybeSingle();

  if (!booking || isDemoBooking(booking) || !booking.assigned_tech_id) {
    return NextResponse.json({ error: "This tracking link is not valid." }, { status: 404 });
  }

  const { data: fix } = await supabaseAdmin
    .from("tech_locations")
    .select("latitude, longitude, booking_id")
    .eq("tech_id", booking.assigned_tech_id)
    .maybeSingle();

  const archived = radioIsArchived({
    phase: ((booking.metadata || {}) as Record<string, unknown>).job_phase as string | null | undefined,
    status: booking.status,
    bookingId: booking.id,
    destination: { latitude: booking.latitude, longitude: booking.longitude },
    fix,
  });

  if (archived) {
    return NextResponse.json({ ok: false, archived: true }, { status: 409 });
  }

  const { error } = await supabaseAdmin.from("booking_messages").insert({
    booking_id: booking.id,
    sender_role: "customer",
    sender_id: null,
    sender_name: null,
    body: "Missed internet call",
  });

  if (error) {
    console.error("Missed-call message failed:", error.message);
    return NextResponse.json({ error: "Could not record the missed call" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
