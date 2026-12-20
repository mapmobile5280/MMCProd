import { NextResponse } from "next/server";
import { canActForOtherStaff, requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";

// One distance function for the whole app, so the range check, the error the
// technician reads and the tracking map all measure the same way.
import { distanceMiles as getDistance } from "@/lib/tech-tracking";
import { planRoute } from "@/lib/tech-routing";
import type { RoutePlan } from "@/lib/route-plan";
// What decides whether a technician may claim a job, in one block, so the check
// and the sentence they read can never disagree.
const ACCEPT_RANGE_MILES = 15; // how far from the customer a claim may be made
const ARRIVAL_BUFFER_MINUTES = 30; // how early an appointment may be claimed
const COMPLETION_WINDOW_MINUTES = 30; // how close to finishing the current job
const DEFAULT_JOB_HOURS = 2; // assumed length when no duration is recorded
const ACCEPT_GRACE_MINUTES = 15; // grace after claiming while already deployed
const JOB_LOCKOUT_MINUTES = 20; // lockout after declining a job

export async function POST(req: Request) {
  const auth = await requireStaff(req, { permission: "tech.jobs.update" });
  if ("response" in auth) return auth.response;

  try {
    const { bookingId, techId, mapId, techName, techLat, techLon } = await req.json();

    if (!bookingId || !techId) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!canActForOtherStaff(auth.session) && techId !== auth.session.userId) {
      return NextResponse.json(
        { error: "You can only accept jobs for yourself." },
        { status: 403 }
      );
    }

    // 1. Fetch Technician Profile
    const { data: techProfile, error: techError } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", techId)
      .single();

    if (techError || !techProfile) {
      return NextResponse.json({ error: "Technician profile not found" }, { status: 404 });
    }

    // 2. Fetch Booking Details
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      // No embed here: `bookings` has no declared FK to `addresses`, so the join
      // errors out and turns every accept into a 404.
      .select("*")
      .eq("id", bookingId)
      .single();

    if (bookingError || !booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    // --- ELIGIBILITY CHECKS ---

    // 2.1. Lockout Check
    if (booking.lockout_until && new Date(booking.lockout_until) > new Date() && booking.last_attempted_tech_id === techId) {
      return NextResponse.json({ 
        error: "Technician Locked", 
        locked: true,
        message: `You are currently in a ${JOB_LOCKOUT_MINUTES}-minute lockout for this specific job.`
      }, { status: 403 });
    }

    // 2.2. Geolocation Check
    if (techLat && techLon && booking.latitude && booking.longitude) {
      const distance = getDistance(techLat, techLon, booking.latitude, booking.longitude);
      if (distance > ACCEPT_RANGE_MILES) {
        return NextResponse.json({ error: `Out of range (${distance.toFixed(1)} miles). Must be within ${ACCEPT_RANGE_MILES} miles.` }, { status: 403 });
      }
    }

    // 2.3. Arrival Buffer Check (30 mins)
    const now = new Date();
    let arrivalTime = new Date(booking.booking_date);

    // Parse scheduled_time (e.g., "01:00 PM") and merge with booking_date
    if (booking.scheduled_time) {
      const timeMatch = booking.scheduled_time.match(/(\d+):(\d+)\s*(AM|PM)/i);
      if (timeMatch) {
        let hours = parseInt(timeMatch[1], 10);
        const minutes = parseInt(timeMatch[2], 10);
        const ampm = timeMatch[3].toUpperCase();

        if (ampm === "PM" && hours < 12) hours += 12;
        if (ampm === "AM" && hours === 12) hours = 0;

        // Construct date using components to avoid timezone shift issues with "YYYY-MM-DD"
        // Handle both simple "YYYY-MM-DD" and full ISO strings
        const dateOnly = booking.booking_date.split("T")[0];
        const dateParts = dateOnly.split("-");
        if (dateParts.length === 3) {
          const year = parseInt(dateParts[0], 10);
          const month = parseInt(dateParts[1], 10) - 1;
          const day = parseInt(dateParts[2], 10);
          arrivalTime = new Date(year, month, day, hours, minutes);
        } else {
          arrivalTime.setHours(hours, minutes, 0, 0);
        }
      }
    }

    const bufferLimit = new Date(now.getTime() + ARRIVAL_BUFFER_MINUTES * 60000);
    if (arrivalTime < bufferLimit) {
      return NextResponse.json({ 
        error: `Arrival buffer violation. Must opt-in at least ${ARRIVAL_BUFFER_MINUTES} minutes before appointment.`,
        details: {
          arrivalTime: arrivalTime.toISOString(),
          now: now.toISOString(),
          bufferLimit: bufferLimit.toISOString(),
          scheduledTime: booking.scheduled_time
        }
      }, { status: 403 });
    }

    // 2.4. Current Status Logic
    if (techProfile.tech_status === 'deployed') {
      // Must be within the completion window of the current job
      // `.single()` throws when the technician has no job in progress, which is
      // the normal case; `maybeSingle` keeps the branch meaningful.
      const { data: currentJobs } = await supabaseAdmin
        .from("bookings")
        .select("*")
        .eq("assigned_tech_id", techId)
        .eq("status", "in_progress")
        .maybeSingle();

      if (currentJobs) {
        // Simple logic: if in_progress, check if they've been working long enough or estimate completion
        // They must be within the completion window of their expected finish;
        // without a recorded duration, the policy default is used.
        // `bookings` has no assigned_at column; the claim time is in metadata.
        const startTime = new Date(
          currentJobs.start_time || currentJobs.metadata?.accepted_at || currentJobs.created_at
        );
        const expectedCompletion = new Date(startTime.getTime() + DEFAULT_JOB_HOURS * 60 * 60000);
        const windowBeforeCompletion = new Date(
          expectedCompletion.getTime() - COMPLETION_WINDOW_MINUTES * 60000
        );
        
        if (now < windowBeforeCompletion) {
          return NextResponse.json({ error: `Currently deployed. You must be within ${COMPLETION_WINDOW_MINUTES} minutes of completion to opt-in.` }, { status: 403 });
        }
      }
    }

    // --- SUCCESS: ASSIGN JOB ---

    // Accepting is only a claim. The drive to the customer starts later, on the
    // job's own day, via /api/tech/jobs/[id]/en-route: a job booked two weeks out
    // must not put the technician "en route" for a fortnight. `bookings` has no
    // assigned_at column either, so the claim time lives in metadata.
    const updateData: any = {
      assigned_tech_id: techId,
      status: "confirmed",
      last_attempted_tech_id: techId,
      metadata: {
        ...(booking.metadata || {}),
        job_phase: "accepted",
        accepted_at: now.toISOString(),
      },
    };

    // Trigger the grace period if the technician is deployed
    if (techProfile.tech_status === 'deployed') {
      updateData.opt_in_at = now.toISOString();
    }

    const { data: updatedBooking, error: updateError } = await supabaseAdmin
      .from("bookings")
      .update(updateData)
      .eq("id", bookingId)
      .is("assigned_tech_id", null)
      .in("status", ["confirmed", "pending"])
      .select()
      .maybeSingle();

    if (updateError) throw updateError;
    if (!updatedBooking) {
      return NextResponse.json(
        { error: "Another technician already accepted this job." },
        { status: 409 }
      );
    }

    // The route to the customer is drawn the moment the job is claimed, from
    // the technician's own last position, and stored on the job. It is the
    // preferred line the crew is expected to follow, so the customer map can
    // show it before the drive starts and keep it while they move along it.
    // A job claimed weeks ahead keeps the plan: it is refreshed on the drive.
    const { data: claimFix } = await supabaseAdmin
      .from("tech_locations")
      .select("latitude, longitude")
      .eq("tech_id", techId)
      .maybeSingle();

    const fromLat = Number.isFinite(Number(techLat))
      ? Number(techLat)
      : Number(claimFix?.latitude);
    const fromLon = Number.isFinite(Number(techLon))
      ? Number(techLon)
      : Number(claimFix?.longitude);
    const toLat = booking.latitude === null ? NaN : Number(booking.latitude);
    const toLon = booking.longitude === null ? NaN : Number(booking.longitude);

    let claimedRoute: RoutePlan | null = null;
    if (
      [fromLat, fromLon, toLat, toLon].every((value) => Number.isFinite(value)) &&
      Math.abs(fromLat) <= 90 &&
      Math.abs(fromLon) <= 180
    ) {
      claimedRoute = await planRoute(fromLat, fromLon, toLat, toLon);
    }

    if (claimedRoute) {
      await supabaseAdmin
        .from("bookings")
        .update({
          metadata: {
            ...(updatedBooking.metadata || {}),
            route_plan: claimedRoute,
            route_planned_at: claimedRoute.plannedAt,
          },
        })
        .eq("id", bookingId);
    }

    // Status changes happen when the technician actually heads out or arrives,
    // not when the job is claimed weeks in advance.

    // Log audit
    await logAudit({
      client: supabaseAdmin,
      // The service-role client has no session, so the actor must be named or
      // the audit row is silently dropped.
      performedBy: auth.session.userId,
      action: "UPDATE_BOOKING",
      entityType: "booking",
      entityId: bookingId,
      metadata: {
        type: "job_assignment",
        tech_id: techId,
        tech_map_id: mapId,
        tech_name: techName,
        assigned_at: now.toISOString(),
        grace_period_active: !!updateData.opt_in_at
      }
    });

    return NextResponse.json({ 
      success: true, 
      booking: updatedBooking,
      routePlan: claimedRoute,
      // Accepting is a claim, not a departure: the drive starts on the job's
      // own day through /en-route, so this message must not announce one.
      message: updateData.opt_in_at
        ? `Job accepted. Finish the current installation within ${ACCEPT_GRACE_MINUTES} minutes.`
        : "Job accepted. You can head out on the job's date.",
    });
  } catch (error: any) {
    console.error("Accept Job Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
