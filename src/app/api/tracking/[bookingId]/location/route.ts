import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireStaff } from "@/lib/api-auth";
import {
  ARRIVAL_RADIUS_MILES,
  distanceMiles,
  fixAgeSeconds,
  fixIsStale,
  trackingStatus,
} from "@/lib/tech-tracking";
import { readRoutePlan, snapToRoute } from "@/lib/route-plan";
import { isDemoBooking } from "@/lib/seeded-jobs";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Just the technician's position, for the one-second map refresh.
 *
 * The map redraws its marker, ring and route line every second while it is on
 * screen, but the rest of the page must not refetch: this endpoint is deliberately
 * tiny — no routing call, no audit trail, no ETA maths — so the fast loop costs
 * one indexed read per second instead of a full tracking payload.
 *
 * Allowed viewers: the booking's customer, its assigned technician, or staff.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;

  // Staff and hub-session technicians authenticate through the staff helpers;
  // customers bring a Supabase access token.
  const staff = await requireStaff(request, { permission: "bookings.track" });
  let viewerId: string | null = null;
  let isStaff = false;

  if ("session" in staff) {
    viewerId = staff.session.userId;
    isStaff = true;
  } else {
    const header = request.headers.get("authorization") || "";
    if (!header.toLowerCase().startsWith("bearer ")) {
      return NextResponse.json({ error: "Sign in to track this job" }, { status: 401 });
    }
    const { data } = await supabase.auth.getUser(header.slice(7).trim());
    if (!data?.user) {
      return NextResponse.json({ error: "Sign in to track this job" }, { status: 401 });
    }
    viewerId = data.user.id;
  }

  try {
    const { data: booking } = await supabase
      .from("bookings")
      .select("id, user_id, assigned_tech_id, metadata, status, latitude, longitude")
      .eq("id", bookingId)
      .maybeSingle();

    if (!booking) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }
    // Same split as the payload: staff may watch the seeded walkthrough, a
    // customer may not be shown a hand-placed position.
    if (isDemoBooking(booking) && !isStaff) {
      return NextResponse.json(
        { error: "Live tracking is not available for this job" },
        { status: 404 }
      );
    }

    if (!isStaff && booking.user_id !== viewerId && booking.assigned_tech_id !== viewerId) {
      return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
    }

    if (!booking.assigned_tech_id) {
      return NextResponse.json({ fix: null }, { headers: { "Cache-Control": "no-store" } });
    }

    const { data: location } = await supabase
      .from("tech_locations")
      .select("latitude, longitude, heading, speed_mps, accuracy_m, updated_at, booking_id")
      .eq("tech_id", booking.assigned_tech_id)
      .maybeSingle();

    if (!location || (location.booking_id && location.booking_id !== booking.id)) {
      return NextResponse.json({ fix: null }, { headers: { "Cache-Control": "no-store" } });
    }

    // The car is shown on the line it was given to drive, so the fast loop snaps
    // exactly like the full payload does. Without this the marker and the ETA
    // would disagree: one on the road, the other at a raw fix beside it.
    const metadata = (booking.metadata || {}) as Record<string, any>;
    const plan = readRoutePlan(metadata.route_plan);
    const snapped = plan
      ? snapToRoute(plan.geometry, {
          latitude: Number(location.latitude),
          longitude: Number(location.longitude),
        })
      : null;
    const latitude = snapped?.latitude ?? Number(location.latitude);
    const longitude = snapped?.longitude ?? Number(location.longitude);
    const destLat = booking.latitude === null ? null : Number(booking.latitude);
    const destLon = booking.longitude === null ? null : Number(booking.longitude);
    const arrivedByDistance =
      destLat !== null &&
      destLon !== null &&
      Number.isFinite(destLat) &&
      Number.isFinite(destLon) &&
      distanceMiles(latitude, longitude, destLat, destLon) <= ARRIVAL_RADIUS_MILES;
    const tracking = trackingStatus({
      phase: metadata.job_phase,
      status: booking.status,
      enRouteAt: metadata.en_route_at,
      fixUpdatedAt: location.updated_at,
      anchorAt: metadata.track_anchor?.at ?? null,
      arrivedByDistance,
    });
    if (!tracking.active) {
      return NextResponse.json(
        { fix: null, state: tracking.state, error: tracking.error },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        fix: {
          latitude,
          longitude,
          heading: location.heading === null ? null : Number(location.heading),
          updatedAt: location.updated_at,
          ageSeconds: fixAgeSeconds(location.updated_at) ?? 0,
          stale: fixIsStale(location.updated_at),
        },
        state: tracking.state,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    console.error("Live location read failed:", err);
    return NextResponse.json({ error: "Could not read location" }, { status: 500 });
  }
}
