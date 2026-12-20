import { NextResponse } from "next/server";
import { canActForOtherStaff, requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";
import { releaseCardHoldsForBooking } from "@/lib/card-on-file";

export async function POST(req: Request) {
  const auth = await requireStaff(req, { permission: "tech.jobs.update" });
  if ("response" in auth) return auth.response;

  try {
    const { 
      bookingId, 
      techId, 
      vehicleYear, 
      vehicleMake, 
      vehicleModel, 
      installType,
      notes,
      signature,
    } = await req.json();

    if (!bookingId || !techId) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!canActForOtherStaff(auth.session) && techId !== auth.session.userId) {
      return NextResponse.json(
        { error: "You can only complete your own jobs." },
        { status: 403 }
      );
    }

    // 1. Get the booking to find start_time and opt_in_at
    const { data: bookingData, error: fetchError } = await supabaseAdmin
      .from("bookings")
      .select("*")
      .eq("id", bookingId)
      .single();

    if (fetchError || !bookingData) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    if (bookingData.assigned_tech_id !== techId) {
      return NextResponse.json(
        { error: "This job is not assigned to you." },
        { status: 403 }
      );
    }

    const startTime = new Date(bookingData.start_time || bookingData.assigned_at);
    const completionTime = new Date();
    const elapsedTimeMinutes = Math.round((completionTime.getTime() - startTime.getTime()) / 60000);

    // 2. Update booking to completed
    const { data: booking, error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "completed",
        completion_time: completionTime.toISOString(),
        elapsed_time: elapsedTimeMinutes,
        vehicle_year: vehicleYear,
        vehicle_make: vehicleMake,
        vehicle_model: vehicleModel,
        install_type: installType,
        opt_in_at: null, // Clear grace period if this was the "completing" job
        metadata: {
          ...(bookingData.metadata || {}),
          job_phase: 'completed',
          completed_at: completionTime.toISOString(),
          // Sign-off travels with the job: notes from the tech, signature from
          // the customer. Neither is exposed by the public tracking link.
          completion_notes: typeof notes === "string" ? notes.slice(0, 4000) : null,
          signature_data_url:
            typeof signature === "string" && signature.startsWith("data:image/")
              ? signature.slice(0, 400_000)
              : null,
        },
        updated_at: new Date().toISOString()
      })
      .eq("id", bookingId)
      .select()
      .single();

    if (updateError) throw updateError;

    // 3. Update Technician Status
    // Check if tech has any other active jobs
    const { count } = await supabaseAdmin
      .from("bookings")
      .select("*", { count: 'exact', head: true })
      .eq("assigned_tech_id", techId)
      .in("status", ["confirmed", "in_progress"]);

    const newStatus = count && count > 0 ? 'deployed' : 'available';
    
    await supabaseAdmin
      .from("profiles")
      .update({ tech_status: newStatus })
      .eq("id", techId);

    // 4. Log audit
    await logAudit({
      client: supabaseAdmin,
      action: "COMPLETE_JOB",
      entityType: "booking",
      entityId: bookingId,
      metadata: {
        tech_id: techId,
        completion_time: completionTime.toISOString(),
        elapsed_time: elapsedTimeMinutes,
        year: vehicleYear,
        make: vehicleMake,
        model: vehicleModel,
        install_type: installType,
        new_tech_status: newStatus
      }
    });

    // 5. The card settles up to a day after the appointment. Keep the $20
    // pullable for that window so a late cancellation or reschedule can still
    // be collected, then let it drop off on its own.
    await releaseCardHoldsForBooking(bookingId, "job_completed", { keepWhileSettling: true });

    return NextResponse.json({ success: true, booking, tech_status: newStatus });
  } catch (error: any) {
    console.error("Complete Job Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
