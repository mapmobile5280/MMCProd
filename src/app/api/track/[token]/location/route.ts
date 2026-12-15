import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  ARRIVAL_RADIUS_MILES,
  distanceMiles,
  fixAgeSeconds,
  fixIsStale,
  trackingStatus,
} from "@/lib/tech-tracking";
import { readRoutePlan, snapToRoute } from "@/lib/route-plan";
import { bookingByTrackingToken } from "@/lib/tracking-token";
import { isDemoBooking } from "@/lib/seeded-jobs";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Position only, for the public map's fast loop.
 *
 * Same trade as the signed-in endpoint: no routing call, no audit read, one
 * indexed lookup, so a customer watching the map at four-second intervals costs
 * almost nothing.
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

  try {
    const { data: booking } = await supabase
      .from("bookings")
      .select("id, assigned_tech_id, metadata, status, latitude, longitude")
      .eq("id", match.id)
      .maybeSingle();

    // Same rule as the payload: no hand-placed positions for demo bookings.
    if (!booking || isDemoBooking(booking)) {
      return NextResponse.json({ error: "This tracking link is not valid." }, { status: 404 });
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

    // Same snapping as the signed-in loop: a link holder watching the fast map
    // must see the car on the road it was handed, not beside it.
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
    console.error("Public location read failed:", err);
    return NextResponse.json({ error: "Could not read location" }, { status: 500 });
  }
}
