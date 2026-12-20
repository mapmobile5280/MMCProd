import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { ARRIVAL_RADIUS_MILES, distanceMiles } from "@/lib/tech-tracking";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * The chat between a customer and the technician driving to them.
 *
 * It is open from the moment a crew member is assigned and until they are on
 * site: after arrival the thread is read-only, and the stored rows are the
 * archive of what was said before the install. Writing is refused on the server,
 * not just hidden in the UI, so a late client cannot keep chatting.
 */
const ARCHIVED_PHASES = ["arrived", "in_progress", "completed"];
const MAX_BODY = 2000;

type Viewer = { role: "tech" | "customer"; id: string; name: string | null };

async function viewerFor(request: NextRequest): Promise<Viewer | null> {
  const staff = await requireStaff(request, { permission: "bookings.communicate" });
  if ("session" in staff) {
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("full_name, role")
      .eq("id", staff.session.userId)
      .maybeSingle();
    return {
      role: "tech",
      id: staff.session.userId,
      name: profile?.full_name ?? null,
    };
  }

  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabase.auth.getUser(header.slice(7).trim());
  if (!data?.user) return null;
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("full_name")
    .eq("id", data.user.id)
    .maybeSingle();
  return { role: "customer", id: data.user.id, name: profile?.full_name ?? null };
}

async function loadThread(bookingId: string) {
  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("id, user_id, assigned_tech_id, status, metadata, latitude, longitude")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return null;

  const phase = String((booking.metadata || {}).job_phase || "");
  let archived =
    ARCHIVED_PHASES.includes(phase) ||
    ["completed", "cancelled"].includes(String(booking.status));

  // Arrival is the geofence, not only the button: a technician parked at the
  // address closes the thread even if nobody pressed "I've arrived".
  if (
    !archived &&
    booking.assigned_tech_id &&
    booking.latitude !== null &&
    booking.longitude !== null
  ) {
    const { data: fix } = await supabaseAdmin
      .from("tech_locations")
      .select("latitude, longitude, booking_id")
      .eq("tech_id", booking.assigned_tech_id)
      .maybeSingle();

    if (fix && (!fix.booking_id || fix.booking_id === booking.id)) {
      const miles = distanceMiles(
        Number(fix.latitude),
        Number(fix.longitude),
        Number(booking.latitude),
        Number(booking.longitude)
      );
      if (miles <= ARRIVAL_RADIUS_MILES) archived = true;
    }
  }

  const { data: messages } = await supabaseAdmin
    .from("booking_messages")
    .select("id, sender_role, sender_name, body, created_at")
    .eq("booking_id", bookingId)
    .order("created_at", { ascending: true })
    .limit(200);

  return { booking, archived, phase, messages: messages ?? [] };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const viewer = await viewerFor(request);
  if (!viewer) {
    return NextResponse.json({ error: "Sign in to read this chat" }, { status: 401 });
  }

  const thread = await loadThread(bookingId);
  if (!thread) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const isStaff = viewer.role === "tech";
  if (!isStaff && thread.booking.user_id !== viewer.id) {
    return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
  }
  if (isStaff && thread.booking.assigned_tech_id !== viewer.id) {
    const { data: staffProfile } = await supabaseAdmin
      .from("profiles")
      .select("role")
      .eq("id", viewer.id)
      .maybeSingle();
    if (!["admin", "manager"].includes(String(staffProfile?.role || ""))) {
      return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
    }
  }

  return NextResponse.json(
    { messages: thread.messages, archived: thread.archived, phase: thread.phase, viewer: viewer.role },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const viewer = await viewerFor(request);
  if (!viewer) {
    return NextResponse.json({ error: "Sign in to message the technician" }, { status: 401 });
  }

  const body = String(((await request.json().catch(() => ({}))) as { body?: string }).body || "")
    .trim()
    .slice(0, MAX_BODY);
  if (!body) {
    return NextResponse.json({ error: "Write a message first" }, { status: 400 });
  }

  const thread = await loadThread(bookingId);
  if (!thread) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const isStaff = viewer.role === "tech";
  if (!isStaff && thread.booking.user_id !== viewer.id) {
    return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
  }
  if (isStaff && thread.booking.assigned_tech_id !== viewer.id) {
    const { data: staffProfile } = await supabaseAdmin
      .from("profiles")
      .select("role")
      .eq("id", viewer.id)
      .maybeSingle();
    if (!["admin", "manager"].includes(String(staffProfile?.role || ""))) {
      return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
    }
  }

  if (thread.archived) {
    return NextResponse.json(
      { error: "The technician has arrived. This chat is now archived.", archived: true },
      { status: 409 }
    );
  }

  const { data: inserted, error } = await supabaseAdmin
    .from("booking_messages")
    .insert({
      booking_id: bookingId,
      sender_role: viewer.role,
      sender_id: viewer.id,
      sender_name: viewer.name,
      body,
    })
    .select("id, sender_role, sender_name, body, created_at")
    .single();

  if (error) {
    console.error("Message write failed:", error.message);
    return NextResponse.json({ error: "Could not send the message" }, { status: 500 });
  }

  return NextResponse.json(
    { message: inserted, archived: false },
    { headers: { "Cache-Control": "no-store" } }
  );
}
