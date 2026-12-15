import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  ARRIVAL_RADIUS_MILES,
  distanceMiles,
  fixAgeSeconds,
  fixIsStale,
  trackingStatus,
  travelEstimate,
  type TrackAnchor,
  type TrackingPayload,
} from "@/lib/tech-tracking";
import { routeToAddress, routeViaOsrm } from "@/lib/tech-routing";
import { planRemainingSeconds, readRoutePlan, routeProgress, snapToRoute } from "@/lib/route-plan";
import { bookingByTrackingToken } from "@/lib/tracking-token";
import { isDemoBooking } from "@/lib/seeded-jobs";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * The customer view of an assigned job, reached through the tracking link.
 *
 * This is what a customer opens from a text message, so it carries no session:
 * the unguessable token in the path is the credential. It exposes only what the
 * customer already knows or is about to see — their own address, the technician's
 * name and arrival, and the site's contact routing. No customer phone number, no
 * notes, no audit trail, and no other booking id.
 *
 * A completed or cancelled job stops resolving after a grace window, so a link
 * forwarded months ago cannot be used to read a stale job.
 */
const LINK_GRACE_MS = 24 * 60 * 60 * 1000;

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
      .select(
        "id, status, metadata, assigned_tech_id, latitude, longitude, booking_date, scheduled_time, address_id, vehicle_id, vehicle_year, vehicle_make, vehicle_model, install_type, tech_contact_phone, updated_at"
      )
      .eq("id", match.id)
      .maybeSingle();

    if (!booking) {
      return NextResponse.json({ error: "This tracking link is not valid." }, { status: 404 });
    }

    // A seeded or demo booking has a hand-placed technician, not a drive: the
    // link answers exactly like an expired one rather than show a fake journey.
    if (isDemoBooking(booking)) {
      return NextResponse.json({ error: "This tracking link is not valid." }, { status: 404 });
    }

    const closed = ["completed", "cancelled"].includes(String(booking.status));
    const closedAt = (booking.metadata || {}).completed_at || booking.updated_at;
    if (closed && closedAt && Date.now() - new Date(closedAt).getTime() > LINK_GRACE_MS) {
      return NextResponse.json({ error: "This job has finished." }, { status: 410 });
    }

    let address: any = null;
    if (booking.address_id) {
      const { data } = await supabase
        .from("addresses")
        .select("street, city, state")
        .eq("id", booking.address_id)
        .maybeSingle();
      address = data ?? null;
    }

    let vehicleRow: any = null;
    if (booking.vehicle_id) {
      const { data } = await supabase
        .from("vehicles")
        .select("year, make, model, type")
        .eq("id", booking.vehicle_id)
        .maybeSingle();
      vehicleRow = data ?? null;
    }
    const vehicleParts = vehicleRow
      ? [vehicleRow.year, vehicleRow.make, vehicleRow.model]
      : [booking.vehicle_year, booking.vehicle_make, booking.vehicle_model];
    const vehicleLabel = vehicleParts.filter(Boolean).join(" ").trim();

    let tech: TrackingPayload["tech"] = null;
    let fix: TrackingPayload["fix"] = null;

    if (booking.assigned_tech_id) {
      const { data: techProfile } = await supabase
        .from("profiles")
        .select("id, full_name, map_id, phone_number, tech_fun_fact")
        .eq("id", booking.assigned_tech_id)
        .maybeSingle();

      if (techProfile) {
        const name = String(techProfile.full_name || "Your technician").trim();
        tech = {
          id: techProfile.id,
          name,
          mapId: techProfile.map_id ?? null,
          phone: techProfile.phone_number ?? null,
          funFact: techProfile.tech_fun_fact ?? null,
          initials: name
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase() || "")
            .join(""),
        };
      }

      const { data: location } = await supabase
        .from("tech_locations")
        .select("latitude, longitude, heading, speed_mps, accuracy_m, updated_at, booking_id")
        .eq("tech_id", booking.assigned_tech_id)
        .maybeSingle();

      if (location && (!location.booking_id || location.booking_id === booking.id)) {
        fix = {
          latitude: Number(location.latitude),
          longitude: Number(location.longitude),
          heading: location.heading === null ? null : Number(location.heading),
          speedMps: location.speed_mps === null ? null : Number(location.speed_mps),
          accuracyM: location.accuracy_m === null ? null : Number(location.accuracy_m),
          updatedAt: location.updated_at,
          ageSeconds: fixAgeSeconds(location.updated_at) ?? 0,
          stale: fixIsStale(location.updated_at),
        };
      }
    }

    const destination = {
      latitude: booking.latitude === null ? null : Number(booking.latitude),
      longitude: booking.longitude === null ? null : Number(booking.longitude),
      label: address ? [address.street, address.city, address.state].filter(Boolean).join(", ") : null,
    };

    const metadata = booking.metadata || {};
    const phase: string | null = metadata.job_phase || null;

    // The car is drawn on the line it was told to follow, not at a raw fix that
    // can sit off the road: snap onto the frozen plan, keep the real position
    // only when the crew is clearly somewhere else.
    const plan = readRoutePlan(metadata.route_plan);
    // Use the frozen plan only while the car is on it; a car far off the line
    // gets a live route so the map still draws a road from car to address.
    const activePlan = plan && (!fix || routeProgress(plan.geometry, fix) !== null) ? plan : null;
    if (activePlan && fix) {
      const snapped = snapToRoute(activePlan.geometry, fix);
      if (snapped) {
        fix = { ...fix, latitude: snapped.latitude, longitude: snapped.longitude };
      }
    }

    const hasBoth = fix !== null && destination.latitude !== null && destination.longitude !== null;
    const miles = hasBoth
      ? Math.round(distanceMiles(fix!.latitude, fix!.longitude, destination.latitude!, destination.longitude!) * 100) / 100
      : null;
    // The route the technician was handed when they set off wins: the customer
    // must watch the line dispatch gave, not a line redrawn from the car. A
    // live route is only the fallback for a job with no plan on file.
    // Read-only: whoever holds this link can watch the drive, but cannot make
    // the app buy a route or write to the job. Re-pricing belongs to the
    // technician's authenticated position ping.
    const routed = activePlan
      ? {
          durationSeconds: activePlan.durationSeconds,
          distanceMiles: activePlan.distanceMiles,
          geometry: activePlan.geometry,
          source: activePlan.source as "mapbox" | "osrm" | "straight",
          durationTypicalSeconds: activePlan.durationTypicalSeconds ?? null,
          trafficDelaySeconds: activePlan.trafficDelaySeconds ?? null,
          repriced: activePlan.repriced
            ? {
                atMiles: activePlan.repriced.atMiles,
                durationSeconds: activePlan.repriced.durationSeconds,
              }
            : null,
        }
      : hasBoth
        ? // Without a Mapbox token there is still a real road route available from
          // OSRM; only a job whose providers both fail falls back to a straight line.
          (await routeToAddress(fix!.latitude, fix!.longitude, destination.latitude!, destination.longitude!)) ??
          (await routeViaOsrm(fix!.latitude, fix!.longitude, destination.latitude!, destination.longitude!))
        : null;

    const progress = routeProgress(routed?.geometry ?? null, fix);
    const remainingSeconds = activePlan
      ? planRemainingSeconds(activePlan, progress)
      : routed?.durationSeconds ?? null;
    const remainingMiles =
      activePlan && progress ? progress.milesRemaining : routed?.distanceMiles ?? miles;
    // The tech's own number when the profile has one, otherwise the callback
    // number recorded on the job at booking time.
    const contactPhone = String(tech?.phone || booking.tech_contact_phone || metadata.tech_phone || "").replace(
      /[^\d+]/g,
      ""
    ) || null;
    // Arrival is a geofence as well as a phase, exactly as on the signed-in
    // view: a technician parked at the address should not still read "on the
    // way" just because nobody pressed the arrive button.
    const arrivedByDistance = miles !== null && miles <= ARRIVAL_RADIUS_MILES;
    const tracking = trackingStatus({
      phase,
      status: booking.status,
      enRouteAt: metadata.en_route_at ?? null,
      fixUpdatedAt: fix?.updatedAt ?? null,
      anchorAt: (metadata.track_anchor as TrackAnchor | undefined)?.at ?? null,
      arrivedByDistance,
    });
    const arrived = tracking.state === "arrived";
    // One decision for the whole payload: once arrived, the distance left, the
    // minutes left and the arrival stamp all go to zero together, so the link
    // can never read "on site" beside a countdown to the address. Before the
    // drive starts or after it stops being live, no position or countdown is
    // published at all.
    const travel = tracking.active
      ? travelEstimate({
          arrived,
          remainingSeconds,
          remainingMiles,
          straightMiles: miles,
          anchorAt: fix?.updatedAt ?? null,
        })
      : tracking.state === "arrived"
        ? { distanceMiles: 0, etaMinutes: 0, arrivalAt: null }
        : { distanceMiles: null, etaMinutes: null, arrivalAt: null };

    const payload: TrackingPayload = {
      bookingId: booking.id,
      status: String(booking.status || ""),
      phase,
      waitingForTech: false,
      appointment: {
        date: booking.booking_date ?? null,
        window: booking.scheduled_time ?? null,
        day: booking.booking_date ? String(booking.booking_date).slice(0, 10) : null,
      },
      destination,
      vehicle: vehicleLabel ? { label: vehicleLabel, type: vehicleRow?.type ?? null } : null,
      job: {
        number: String(booking.id).slice(0, 8).toUpperCase(),
        service: booking.install_type ? String(booking.install_type) : null,
      },
      tech,
      fix: tracking.active ? fix : null,
      distanceMiles: travel.distanceMiles,
      etaMinutes: travel.etaMinutes,
      arrivalAt: travel.arrivalAt,
      route: !tracking.active
        ? null
        : routed
          ? { ...routed, planned: Boolean(activePlan) }
          : miles === null
            ? null
            : { geometry: null, durationSeconds: null, distanceMiles: miles, source: "straight" as const },
      progress: tracking.active ? progress : null,
      arrived,
      tracking,
      // tel:/sms: — a bare number is a relative URL, so the buttons would look
      // right and do nothing on the one page a customer actually taps them.
      contact: {
        call: contactPhone ? `tel:${contactPhone}` : null,
        sms: contactPhone ? `sms:${contactPhone}` : null,
      },
      // Only the milestones a customer should see; the audit trail stays internal.
      events: [
        metadata.en_route_at ? { action: "en_route", at: metadata.en_route_at, summary: "Technician assigned and on the way" } : null,
        metadata.arrived_at ? { action: "arrived", at: metadata.arrived_at, summary: "Technician arrived on site" } : null,
        metadata.started_at ? { action: "started", at: metadata.started_at, summary: "Installation started" } : null,
        metadata.completed_at ? { action: "completed", at: metadata.completed_at, summary: "Installation complete" } : null,
      ].filter(Boolean) as TrackingPayload["events"],
      updatedAt: new Date().toISOString(),
    };

    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    console.error("Public tracking read failed:", err);
    return NextResponse.json({ error: "Could not load tracking" }, { status: 500 });
  }
}
