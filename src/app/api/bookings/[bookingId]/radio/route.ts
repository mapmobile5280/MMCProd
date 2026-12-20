import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { radioChannelFor, radioIsArchived } from "@/lib/job-radio";

/**
 * The live walkie-talkie channel for one job.
 *
 * The radio carries live sound only: audio travels over a Supabase Realtime
 * broadcast channel and is never stored. This route only decides who may join
 * and hands both ends the same channel name. The name carries an HMAC of the
 * booking id so the public channel cannot be guessed by another signed-in user,
 * and the route refuses once the job is closed or the technician has arrived.
 */
async function viewerFor(request: NextRequest): Promise<{ id: string } | null> {
  const staff = await requireStaff(request, { permission: "bookings.communicate" });
  if ("session" in staff) return { id: staff.session.userId };

  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabaseAdmin.auth.getUser(header.slice(7).trim());
  return data?.user ? { id: data.user.id } : null;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const viewer = await viewerFor(request);
  if (!viewer) {
    return NextResponse.json({ error: "Sign in to use the walkie-talkie" }, { status: 401 });
  }

  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("id, user_id, assigned_tech_id, status, metadata, latitude, longitude")
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  let role: "customer" | "tech" | null = null;
  if (booking.user_id && booking.user_id === viewer.id) role = "customer";
  else if (booking.assigned_tech_id && booking.assigned_tech_id === viewer.id) role = "tech";

  if (!role) {
    return NextResponse.json(
      { error: "Only the customer and the technician on this job can use the radio." },
      { status: 403 }
    );
  }

  if (!booking.assigned_tech_id) {
    return NextResponse.json(
      { error: "No technician is on the way yet. The radio opens when one is." },
      { status: 409 }
    );
  }

  const phase = String(((booking.metadata || {}) as Record<string, unknown>).job_phase || "");
  let fix: { latitude: number | null; longitude: number | null; booking_id?: string | null } | null = null;
  if (booking.latitude !== null && booking.longitude !== null) {
    const { data } = await supabaseAdmin
      .from("tech_locations")
      .select("latitude, longitude, booking_id")
      .eq("tech_id", booking.assigned_tech_id)
      .maybeSingle();
    fix = data ?? null;
  }

  const archived = radioIsArchived({
    phase,
    status: booking.status,
    bookingId: booking.id,
    destination: { latitude: booking.latitude, longitude: booking.longitude },
    fix,
  });

  if (archived) {
    return NextResponse.json(
      { error: "The technician has arrived. The radio is now closed.", archived: true },
      { status: 409 }
    );
  }

  return NextResponse.json(
    { channel: radioChannelFor(booking.id), role },
    { headers: { "Cache-Control": "no-store" } }
  );
}
