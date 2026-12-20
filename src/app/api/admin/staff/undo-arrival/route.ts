import { NextResponse } from "next/server";
import { canActForOtherStaff, requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";

/**
 * Undo an arrival that was detected automatically.
 *
 * Auto-arrive is the right default (manual buttons get forgotten), but GPS drifts
 * — a tech passing the address or a bad fix would otherwise start the job's clock
 * early. Production apps give a short window to reverse it, and so does this:
 * only an `arrived` job can be moved back to `en_route`, and never after the
 * installation has actually started.
 */
export async function POST(req: Request) {
  const auth = await requireStaff(req, { permission: "tech.jobs.update" });
  if ("response" in auth) return auth.response;

  try {
    const { bookingId, techId } = await req.json();
    if (!bookingId) {
      return NextResponse.json({ error: "Missing booking" }, { status: 400 });
    }
    if (!canActForOtherStaff(auth.session) && techId && techId !== auth.session.userId) {
      return NextResponse.json({ error: "You can only change your own jobs." }, { status: 403 });
    }

    const { data: booking } = await supabaseAdmin
      .from("bookings")
      .select("id, assigned_tech_id, status, metadata")
      .eq("id", bookingId)
      .maybeSingle();

    if (!booking) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }
    if (booking.assigned_tech_id !== auth.session.userId && !canActForOtherStaff(auth.session)) {
      return NextResponse.json({ error: "This job is not assigned to you." }, { status: 403 });
    }

    const metadata = (booking.metadata || {}) as Record<string, any>;
    if (metadata.job_phase !== "arrived") {
      return NextResponse.json(
        { error: "Only an arrival that has not started yet can be undone." },
        { status: 409 }
      );
    }

    const { arrived_at, arrival_distance_miles, ...rest } = metadata;
    delete rest.track_anchor;
    const now = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from("bookings")
      .update({
        // Back on the road: restart the drive clock so live tracking reopens.
        metadata: { ...rest, job_phase: "en_route", en_route_at: now, track_anchor: null },
        updated_at: now,
      })
      .eq("id", bookingId);

    if (error) throw error;

    await supabaseAdmin
      .from("profiles")
      .update({ tech_status: "en_route" })
      .eq("id", booking.assigned_tech_id);

    await logAudit({
      client: supabaseAdmin,
      action: "UPDATE_BOOKING",
      entityType: "booking",
      entityId: bookingId,
      metadata: {
        type: "tech_arrival_undone",
        tech_id: booking.assigned_tech_id,
        previous_arrived_at: arrived_at ?? null,
        previous_distance_miles: arrival_distance_miles ?? null,
      },
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("Undo arrival failed:", err);
    return NextResponse.json({ error: err?.message || "Could not undo arrival" }, { status: 500 });
  }
}
