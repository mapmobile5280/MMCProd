import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { radioChannelFor, radioIsArchived } from "@/lib/job-radio";

/**
 * Channel and role for the in-app internet call on a job.
 *
 * The customer, the assigned technician and the office (an admin or manager
 * viewing the job console) may call. The hold-to-talk radio keeps its stricter
 * route (/radio), so this route never widens who can use the radio. Like the
 * radio, the call closes once the technician is on site or the job ends.
 */
async function viewerFor(
  request: NextRequest
): Promise<{ id: string; staffRole?: string } | null> {
  const staff = await requireStaff(request, { permission: "bookings.communicate" });
  if ("session" in staff) return { id: staff.session.userId, staffRole: staff.session.role };

  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabaseAdmin.auth.getUser(header.slice(7).trim());
  return data?.user ? { id: data.user.id } : null;
}

type CallRole = "customer" | "tech" | "office";

async function resolveCall(request: NextRequest, bookingId: string) {
  const viewer = await viewerFor(request);
  if (!viewer) {
    return {
      error: NextResponse.json({ error: "Sign in to use the internet call" }, { status: 401 }),
    };
  }

  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("id, user_id, assigned_tech_id, status, metadata, latitude, longitude")
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking) {
    return { error: NextResponse.json({ error: "Job not found" }, { status: 404 }) };
  }

  let role: CallRole | null = null;
  if (booking.user_id && booking.user_id === viewer.id) role = "customer";
  else if (booking.assigned_tech_id && booking.assigned_tech_id === viewer.id) role = "tech";
  else if (viewer.staffRole === "admin" || viewer.staffRole === "manager") role = "office";

  if (!role) {
    return {
      error: NextResponse.json(
        {
          error:
            "Only the customer, the technician or the office can use the internet call on this job.",
        },
        { status: 403 }
      ),
    };
  }

  if (!booking.assigned_tech_id) {
    return {
      error: NextResponse.json(
        { error: "No technician is on the way yet. The internet call opens when one is." },
        { status: 409 }
      ),
    };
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

  if (
    radioIsArchived({
      phase,
      status: booking.status,
      bookingId: booking.id,
      destination: { latitude: booking.latitude, longitude: booking.longitude },
      fix,
    })
  ) {
    return {
      error: NextResponse.json(
        { error: "The technician has arrived. The internet call is now closed.", archived: true },
        { status: 409 }
      ),
    };
  }

  return { viewer, booking, role };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const resolved = await resolveCall(request, bookingId);
  if ("error" in resolved) return resolved.error;

  return NextResponse.json(
    {
      channel: radioChannelFor(resolved.booking.id),
      // The live call has two sides. The office talks as the customer side.
      role: resolved.role === "tech" ? "tech" : "customer",
      // The technician sees this to show who is calling.
      caller: resolved.role === "office" ? "office" : "customer",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * Record a missed internet call in the job chat.
 *
 * The role is the person who started the call: the customer, the assigned
 * technician, or the office. An office call is not saved as the technician's
 * own message, so the crew and the customer can tell who tried to call.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const resolved = await resolveCall(request, bookingId);
  if ("error" in resolved) return resolved.error;

  const { viewer, booking, role } = resolved;
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("full_name")
    .eq("id", viewer.id)
    .maybeSingle();

  const senderName = role === "office" ? "Office" : profile?.full_name ?? null;
  const { error } = await supabaseAdmin.from("booking_messages").insert({
    booking_id: booking.id,
    sender_role: role,
    sender_id: viewer.id,
    sender_name: senderName,
    body: "Missed internet call",
  });

  if (error) {
    console.error("Missed-call message failed:", error.message);
    return NextResponse.json({ error: "Could not record the missed call" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
