import { NextResponse } from "next/server";
import { canActForOtherStaff, requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";
import { canGoEnRoute } from "@/lib/job-window";
import { planRoute } from "@/lib/tech-routing";
import { readRoutePlan } from "@/lib/route-plan";
import { distanceMiles } from "@/lib/tech-tracking";

/**
 * "On my way" — the moment a claimed job becomes an active drive.
 *
 * Accepting a job is only a commitment: a job booked two weeks out is accepted
 * two weeks out and the technician's day stays clear of it until it is due. This
 * endpoint is the second step, and it refuses to run before the job's own date
 * (two hours ahead of the appointment, never the night before).
 */
export async function POST(req: Request) {
  const auth = await requireStaff(req, { permission: "tech.jobs.update" });
  if ("response" in auth) return auth.response;

  try {
    const { bookingId, techId } = await req.json();

    if (!bookingId) {
      return NextResponse.json({ error: "Missing booking id" }, { status: 400 });
    }

    const actor = techId || auth.session.userId;
    if (!canActForOtherStaff(auth.session) && actor !== auth.session.userId) {
      return NextResponse.json(
        { error: "You can only head out to your own jobs." },
        { status: 403 }
      );
    }

    const { data: booking, error: fetchError } = await supabaseAdmin
      .from("bookings")
      .select("id, assigned_tech_id, status, booking_date, scheduled_time, latitude, longitude, metadata")
      .eq("id", bookingId)
      .single();

    if (fetchError || !booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    if (booking.assigned_tech_id !== actor) {
      return NextResponse.json({ error: "This job is not assigned to you." }, { status: 403 });
    }

    if (booking.status !== "confirmed") {
      return NextResponse.json(
        { error: "This job is no longer waiting to start." },
        { status: 409 }
      );
    }

    const phase = booking.metadata?.job_phase;
    if (phase === "arrived" || phase === "in_progress") {
      return NextResponse.json(
        { error: "You are already on site for this job." },
        { status: 409 }
      );
    }

    const decision = canGoEnRoute(
      new Date(),
      booking.booking_date,
      booking.scheduled_time,
      Number(booking.metadata?.job_minutes) || undefined
    );

    if (!decision.allowed) {
      return NextResponse.json(
        {
          error: decision.reason ?? "This job is not due yet.",
          opensAt: decision.window?.opensAt?.toISOString() ?? null,
          scheduledFor: decision.window?.start?.toISOString() ?? null,
        },
        { status: 409 }
      );
    }

    const now = new Date().toISOString();

    // Hand the technician a route the moment they set off, from their own last
    // GPS fix to the job's coordinates. It is stored on the job so the customer
    // watches exactly the line the crew was given, and so the ETA can be read
    // off the same line on both screens. A missing fix or address is not fatal:
    // the job goes en route and the map falls back to a live route.
    const { data: fixRow } = await supabaseAdmin
      .from("tech_locations")
      .select("latitude, longitude")
      .eq("tech_id", actor)
      .maybeSingle();

    const fromLat = fixRow ? Number(fixRow.latitude) : NaN;
    const fromLon = fixRow ? Number(fixRow.longitude) : NaN;
    const toLat = booking.latitude === null ? NaN : Number(booking.latitude);
    const toLon = booking.longitude === null ? NaN : Number(booking.longitude);

    const validStart =
      Number.isFinite(fromLat) &&
      Number.isFinite(fromLon) &&
      Math.abs(fromLat) <= 90 &&
      Math.abs(fromLon) <= 180;

    // The preferred route is the one drawn when the job was claimed. Reuse it so
    // the line does not change under the customer on the first ping; a plan that
    // starts somewhere else (the tech drove home since) is re-drawn from here.
    const claimed = readRoutePlan(booking.metadata?.route_plan);
    const claimedStillFits =
      claimed &&
      validStart &&
      distanceMiles(claimed.from.latitude, claimed.from.longitude, fromLat, fromLon) < 1.5;

    const routePlan =
      claimedStillFits && claimed
        ? claimed
        : validStart && Number.isFinite(toLat) && Number.isFinite(toLon)
          ? await planRoute(fromLat, fromLon, toLat, toLon)
          : null;

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        metadata: {
          ...(booking.metadata || {}),
          job_phase: "en_route",
          en_route_at: now,
          // Movement clock starts at the moment the drive begins; a parked tech
          // who never moves is flagged after two minutes.
          track_anchor: {
            latitude: validStart ? fromLat : null,
            longitude: validStart ? fromLon : null,
            at: now,
          },
          route_plan: routePlan,
          route_planned_at: routePlan?.plannedAt ?? null,
        },
      })
      .eq("id", bookingId)
      .eq("assigned_tech_id", actor)
      .select()
      .single();

    if (updateError) throw updateError;

    await supabaseAdmin.from("profiles").update({ tech_status: "en_route" }).eq("id", actor);

    await logAudit({
      client: supabaseAdmin,
      performedBy: auth.session.userId,
      action: "UPDATE_BOOKING",
      entityType: "booking",
      entityId: bookingId,
      metadata: {
        type: "tech_en_route",
        tech_id: actor,
        en_route_at: now,
        scheduled_for: decision.window?.start?.toISOString() ?? null,
      },
    });

    return NextResponse.json({ success: true, booking: updated, routePlan });
  } catch (error: any) {
    console.error("En route error:", error);
    return NextResponse.json({ error: error?.message || "Could not start the route" }, { status: 500 });
  }
}
