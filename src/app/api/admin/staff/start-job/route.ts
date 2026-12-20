import { NextResponse } from "next/server";
import { canActForOtherStaff, requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";

export async function POST(req: Request) {
  const auth = await requireStaff(req, { permission: "tech.jobs.update" });
  if ("response" in auth) return auth.response;

  try {
    const { bookingId, techId } = await req.json();

    if (!bookingId || !techId) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!canActForOtherStaff(auth.session) && techId !== auth.session.userId) {
      return NextResponse.json(
        { error: "You can only start your own jobs." },
        { status: 403 }
      );
    }

    const { data: current, error: fetchError } = await supabaseAdmin
      .from("bookings")
      .select("assigned_tech_id, metadata")
      .eq("id", bookingId)
      .single();

    if (fetchError || !current) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    if (current.assigned_tech_id !== techId) {
      return NextResponse.json({ error: "This job is not assigned to you." }, { status: 403 });
    }

    const phase = current.metadata?.job_phase;
    if (!canActForOtherStaff(auth.session) && phase !== "arrived") {
      return NextResponse.json(
        { error: "Confirm your arrival before starting the installation." },
        { status: 409 }
      );
    }

    const now = new Date().toISOString();

    // Update booking to in_progress
    const { data: booking, error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "in_progress",
        start_time: now,
        metadata: {
          ...(current.metadata || {}),
          job_phase: "in_progress",
          started_at: now,
        },
      })
      .eq("id", bookingId)
      .select()
      .single();

    if (updateError) throw updateError;

    await supabaseAdmin
      .from("profiles")
      .update({ tech_status: "deployed" })
      .eq("id", techId);

    // Log audit
    await logAudit({
      client: supabaseAdmin,
      action: "START_JOB",
      entityType: "booking",
      entityId: bookingId,
      metadata: {
        tech_id: techId,
        start_time: now
      }
    });

    return NextResponse.json({ success: true, booking });
  } catch (error: any) {
    console.error("Start Job Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
