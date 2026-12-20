import { NextRequest, NextResponse } from "next/server";
import { canActForOtherStaff, requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  ARRIVAL_RADIUS_MILES,
  distanceMiles,
  fixAgeSeconds,
  fixIsStale,
  phaseLabel,
  travelEstimate,
  type TechJobPayload,
} from "@/lib/tech-tracking";
import { routeToAddress, routeViaOsrm } from "@/lib/tech-routing";
import { planRemainingSeconds, readRoutePlan, routeProgress, snapToRoute } from "@/lib/route-plan";

/**
 * The job the technician is driving to, from their own point of view.
 *
 * The customer payload deliberately hides the customer's contact details, and it
 * only lets a customer read their own booking. This route is the mirror image:
 * it requires the caller to be the job's assigned technician (or staff) and it is
 * the source of truth for the crew screen — same fix, same route, same arrival
 * maths the customer is watching, so both sides always agree on the ETA.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const auth = await requireStaff(request, { permission: "tech.access" });
  if ("response" in auth) return auth.response;

  const { bookingId } = await context.params;

  try {
    const { data: booking, error } = await supabaseAdmin
      .from("bookings")
      .select(
        "id, user_id, status, metadata, assigned_tech_id, latitude, longitude, booking_date, scheduled_time, address_id, service_id, vehicle_id, vehicle_year, vehicle_make, vehicle_model, customer_legal_name, customer_preferred_name, tech_contact_phone"
      )
      .eq("id", bookingId)
      .maybeSingle();

    if (error) throw error;
    if (!booking) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    const isStaff = canActForOtherStaff(auth.session);
    if (!isStaff && booking.assigned_tech_id !== auth.session.userId) {
      return NextResponse.json({ error: "This job is not assigned to you." }, { status: 403 });
    }

    // No foreign keys on bookings, so related rows are read separately.
    const [{ data: addressRow }, { data: serviceRow }, { data: vehicleRow }] = await Promise.all([
      booking.address_id
        ? supabaseAdmin
            .from("addresses")
            .select("street, city, state")
            .eq("id", booking.address_id)
            .maybeSingle()
        : Promise.resolve({ data: null } as any),
      booking.service_id
        ? supabaseAdmin.from("services").select("name").eq("id", booking.service_id).maybeSingle()
        : Promise.resolve({ data: null } as any),
      booking.vehicle_id
        ? supabaseAdmin
            .from("vehicles")
            .select("year, make, model, type")
            .eq("id", booking.vehicle_id)
            .maybeSingle()
        : Promise.resolve({ data: null } as any),
    ]);

    const destinationLabel = addressRow
      ? [addressRow.street, addressRow.city, addressRow.state].filter(Boolean).join(", ") || null
      : null;
    const vehicleLabel = (
      vehicleRow
        ? [vehicleRow.year, vehicleRow.make, vehicleRow.model]
        : [booking.vehicle_year, booking.vehicle_make, booking.vehicle_model]
    )
      .filter(Boolean)
      .join(" ")
      .trim() || null;

    let techRow: any = null;
    if (booking.assigned_tech_id) {
      const { data } = await supabaseAdmin
        .from("profiles")
        .select("id, full_name, map_id")
        .eq("id", booking.assigned_tech_id)
        .maybeSingle();
      techRow = data ?? null;
    }

    // Keyed by the job's technician, not the caller: staff can open a crew member's
    // job and must see that crew member's position, not a stale fix of their own.
    const { data: location } = await supabaseAdmin
      .from("tech_locations")
      .select("latitude, longitude, heading, speed_mps, accuracy_m, updated_at, booking_id")
      .eq("tech_id", booking.assigned_tech_id ?? auth.session.userId)
      .maybeSingle();

    const metadata = (booking.metadata || {}) as Record<string, any>;
    const phase: string | null = metadata.job_phase || null;

    let fix: TechJobPayload["fix"] = null;
    if (location && (+location.latitude || +location.longitude)) {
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

    const destination = {
      latitude: booking.latitude === null ? null : Number(booking.latitude),
      longitude: booking.longitude === null ? null : Number(booking.longitude),
      label: destinationLabel,
    };

    // Same rule as the customer map: the crew is shown on the line they were
    // given, so the fix is pulled onto the frozen plan when it is near it.
    const plan = readRoutePlan(metadata.route_plan);
    if (plan && fix) {
      const snapped = snapToRoute(plan.geometry, fix);
      if (snapped) {
        fix = { ...fix, latitude: snapped.latitude, longitude: snapped.longitude };
      }
    }

    const hasDestination = destination.latitude !== null && destination.longitude !== null;
    const miles =
      fix && hasDestination
        ? Math.round(
            distanceMiles(fix.latitude, fix.longitude, destination.latitude!, destination.longitude!) * 100
          ) / 100
        : null;

    // The same frozen plan the customer is watching, so both screens agree on
    // the line, the distance left and the arrival time.
    const routed = plan
      ? {
          durationSeconds: plan.durationSeconds,
          distanceMiles: plan.distanceMiles,
          geometry: plan.geometry,
          source: plan.source as "mapbox" | "osrm" | "straight",
          durationTypicalSeconds: plan.durationTypicalSeconds ?? null,
          trafficDelaySeconds: plan.trafficDelaySeconds ?? null,
        }
      : fix && hasDestination
        ? (await routeToAddress(fix.latitude, fix.longitude, destination.latitude!, destination.longitude!)) ??
          (await routeViaOsrm(fix.latitude, fix.longitude, destination.latitude!, destination.longitude!))
        : null;

    const progress = routeProgress(routed?.geometry ?? null, fix);
    const remainingSeconds = plan ? planRemainingSeconds(plan, progress) : routed?.durationSeconds ?? null;
    const remainingMiles =
      plan && progress ? progress.milesRemaining : routed?.distanceMiles ?? miles;

    const arrived =
      phase === "arrived" ||
      phase === "in_progress" ||
      phase === "completed" ||
      (miles !== null && miles <= ARRIVAL_RADIUS_MILES);
    // The crew screen and the customer link read the same travel numbers, so a
    // vehicle inside the arrival fence reports zero minutes and zero miles on
    // both instead of leaving the frozen plan's drive time on the clock.
    const travel = travelEstimate({
      arrived,
      remainingSeconds,
      remainingMiles,
      straightMiles: miles,
      anchorAt: fix?.updatedAt ?? null,
    });

    const payload: TechJobPayload = {
      bookingId: booking.id,
      status: String(booking.status || ""),
      phase,
      phaseLabel: phaseLabel(phase, booking.status),
      customer: {
        name: booking.customer_preferred_name || booking.customer_legal_name || null,
        phone: booking.tech_contact_phone || null,
      },
      destination,
      service: serviceRow?.name ?? null,
      vehicle: vehicleLabel,
      appointment: {
        date: booking.booking_date ?? null,
        window: booking.scheduled_time ?? null,
      },
      tech: {
        id: String(booking.assigned_tech_id || auth.session.userId),
        name: techRow?.full_name || "You",
        mapId: techRow?.map_id ?? null,
      },
      fix,
      distanceMiles: travel.distanceMiles,
      etaMinutes: travel.etaMinutes,
      arrivalAt: travel.arrivalAt,
      route: routed
        ? { ...routed, planned: Boolean(plan) }
        : miles === null
          ? null
          : { geometry: null, durationSeconds: null, distanceMiles: miles, source: "straight" as const },
      progress,
      arrived,
      canStart: phase === "arrived" || isStaff,
      completed: String(booking.status) === "completed" || phase === "completed",
    };

    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (err: any) {
    console.error("Tech job read failed:", err);
    return NextResponse.json({ error: err?.message || "Could not load job" }, { status: 500 });
  }
}
