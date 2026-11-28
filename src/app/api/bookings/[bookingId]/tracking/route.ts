import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  ARRIVAL_RADIUS_MILES,
  distanceMiles,
  etaMinutes,
  fixAgeSeconds,
  fixIsStale,
  phaseLabel,
  type TrackingEvent,
  type TrackingPayload,
} from "@/lib/tech-tracking";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function getUser(request: NextRequest) {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabase.auth.getUser(header.slice(7).trim());
  return data?.user ?? null;
}

function digitsOnly(value: string | null | undefined) {
  const digits = String(value || "").replace(/[^\d+]/g, "");
  return digits.length >= 7 ? digits : null;
}

function addressLabel(address: any) {
  if (!address) return null;
  const parts = [address.street, address.city, address.state].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/**
 * Routed ETA from the technician's latest fix to the address.
 *
 * Mapbox Directions with live traffic, when a public token is configured. The
 * straight-line estimate is only a fallback: a road route can easily be twice
 * the crow-flies distance, so the fallback is labelled as such in the payload.
 * A short timeout keeps a slow routing service from stalling the poll.
 */
async function routeToAddress(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number
): Promise<{ durationSeconds: number; distanceMiles: number; geometry: [number, number][] | null } | null> {
  const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || "";
  if (!token) return null;

  const url =
    `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/` +
    `${fromLon},${fromLat};${toLon},${toLat}` +
    `?geometries=geojson&overview=full&access_token=${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      routes?: Array<{ duration?: number; distance?: number; geometry?: { coordinates?: [number, number][] } }>;
    };
    const route = json.routes?.[0];
    if (!route?.duration || !route.distance) return null;
    return {
      durationSeconds: Math.round(route.duration),
      distanceMiles: Math.round((route.distance / 1609.34) * 100) / 100,
      geometry: route.geometry?.coordinates ?? null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function eventSummary(action: string | null, metadata: any): string {
  const type = metadata?.type || action || "update";
  switch (type) {
    case "job_assignment":
      return "A technician accepted this job";
    case "tech_location_started":
      return "Technician started driving to you";
    case "tech_arrived":
      return "Technician arrived on site";
    case "job_started":
    case "UPDATE_BOOKING":
      return metadata?.job_phase === "in_progress"
        ? "Installation started"
        : "Job updated";
    case "job_completed":
      return "Installation completed";
    default:
      return String(type).replace(/_/g, " ");
  }
}

/**
 * Everything the customer needs to watch their technician arrive.
 *
 * Ownership is checked server-side against the booking's user_id, and the
 * technician's exact position is only returned for a job that is actually
 * assigned to them. Nothing here is readable without a session.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const user = await getUser(request);

  if (!user) {
    return NextResponse.json({ error: "Sign in to track this job" }, { status: 401 });
  }

  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("id, role")
      .eq("id", user.id)
      .maybeSingle();
    const isStaff = ["admin", "manager"].includes(String(profile?.role || ""));

    // No embedded join for the address: bookings declares no foreign keys, so
    // PostgREST cannot resolve `address:address_id(*)` and the whole read fails.
    const { data: booking, error } = await supabase
      .from("bookings")
      .select(
        "id, user_id, status, payment_status, paid_amount, total_amount, metadata, assigned_tech_id, latitude, longitude, booking_date, scheduled_time, address_id, vehicle_id, vehicle_year, vehicle_make, vehicle_model"
      )
      .eq("id", bookingId)
      .maybeSingle();

    if (error) throw error;
    if (!booking) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    // Vehicles have no foreign key on bookings either, so the row (when one is
    // linked) is read separately and the inline columns are the fallback.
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
    const vehicleLabelText = vehicleParts.filter(Boolean).join(" ").trim();
    const vehicle = vehicleLabelText
      ? { label: vehicleLabelText, type: vehicleRow?.type ?? null }
      : null;

    let address: any = null;
    if (booking.address_id) {
      const { data: addressRow } = await supabase
        .from("addresses")
        .select("street, city, state")
        .eq("id", booking.address_id)
        .maybeSingle();
      address = addressRow ?? null;
    }
    if (!isStaff && booking.user_id !== user.id) {
      return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
    }

    const metadata = (booking.metadata || {}) as Record<string, any>;
    const phase: string | null = metadata.job_phase || null;

    let tech: TrackingPayload["tech"] = null;
    let fix: TrackingPayload["fix"] = null;

    if (booking.assigned_tech_id) {
      const { data: techProfile } = await supabase
        .from("profiles")
        .select("id, full_name, map_id, phone_number")
        .eq("id", booking.assigned_tech_id)
        .maybeSingle();

      if (techProfile) {
        const name = String(techProfile.full_name || "Your technician").trim();
        tech = {
          id: techProfile.id,
          name,
          mapId: techProfile.map_id ?? null,
          phone: techProfile.phone_number ?? null,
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

      // Only share the fix while it belongs to this job; a tech driving to
      // somebody else must not appear as "on the way" to this customer.
      if (location && (!location.booking_id || location.booking_id === booking.id)) {
        const ageSeconds = fixAgeSeconds(location.updated_at) ?? 0;
        fix = {
          latitude: Number(location.latitude),
          longitude: Number(location.longitude),
          heading: location.heading === null ? null : Number(location.heading),
          speedMps: location.speed_mps === null ? null : Number(location.speed_mps),
          accuracyM: location.accuracy_m === null ? null : Number(location.accuracy_m),
          updatedAt: location.updated_at,
          ageSeconds,
          stale: fixIsStale(location.updated_at),
        };
      }
    }

    const destination = {
      latitude: booking.latitude === null ? null : Number(booking.latitude),
      longitude: booking.longitude === null ? null : Number(booking.longitude),
      label: addressLabel(address),
    };

    let miles: number | null = null;
    if (
      fix &&
      destination.latitude !== null &&
      destination.longitude !== null
    ) {
      miles =
        Math.round(
          distanceMiles(
            fix.latitude,
            fix.longitude,
            destination.latitude,
            destination.longitude
          ) * 100
        ) / 100;
    }

    // Route from the current fix. Recomputing on every poll is the point: the
    // ETA follows the technician as they drive, rather than being fixed when
    // the job was accepted.
    let routed: { durationSeconds: number; distanceMiles: number; geometry: [number, number][] | null } | null = null;
    if (fix && destination.latitude !== null && destination.longitude !== null) {
      routed = await routeToAddress(
        fix.latitude,
        fix.longitude,
        destination.latitude,
        destination.longitude
      );
    }

    const paid = Number(booking.paid_amount || 0);
    const scheduled = Boolean(booking.scheduled_time) && booking.scheduled_time !== "No Installation";
    const waitingForTech =
      !booking.assigned_tech_id &&
      paid > 0 &&
      scheduled &&
      !["completed", "cancelled"].includes(String(booking.status));

    const { data: auditRows } = await supabase
      .from("audits")
      .select("action, created_at, metadata")
      .eq("entity_type", "booking")
      .eq("entity_id", bookingId)
      .order("created_at", { ascending: false })
      .limit(6);

    const events: TrackingEvent[] = (auditRows || []).map((row: any) => ({
      action: row.action ?? null,
      at: row.created_at ?? null,
      summary: eventSummary(row.action ?? null, row.metadata),
    }));

    const phone = digitsOnly(tech?.phone ?? metadata.tech_phone ?? null);

    const payload: TrackingPayload = {
      bookingId: booking.id,
      status: String(booking.status || "pending"),
      phase: waitingForTech ? "waiting" : phase,
      waitingForTech,
      appointment: {
        date: booking.booking_date ?? null,
        window: booking.scheduled_time ?? null,
        day: booking.booking_date ? String(booking.booking_date).slice(0, 10) : null,
      },
      destination,
      vehicle,
      tech,
      fix,
      distanceMiles: routed?.distanceMiles ?? miles,
      etaMinutes: routed
        ? Math.max(1, Math.ceil(routed.durationSeconds / 60))
        : miles === null
          ? null
          : etaMinutes(miles),
      arrivalAt: routed
        ? new Date(Date.now() + routed.durationSeconds * 1000).toISOString()
        : miles === null
          ? null
          : new Date(Date.now() + etaMinutes(miles) * 60_000).toISOString(),
      route: routed
        ? { ...routed, source: "mapbox" as const }
        : miles === null
          ? null
          : { geometry: null, durationSeconds: null, distanceMiles: miles, source: "straight" as const },
      arrived:
        phase === "arrived" ||
        phase === "in_progress" ||
        (miles !== null && miles <= ARRIVAL_RADIUS_MILES),
      contact: {
        call: phone ? `tel:${phone}` : null,
        sms: phone ? `sms:${phone}` : null,
      },
      events,
      updatedAt: new Date().toISOString(),
    };

    return NextResponse.json(
      { ...payload, phaseLabel: phaseLabel(payload.phase, payload.status) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const detail = error as { message?: string; details?: string; hint?: string };
    const message =
      (error instanceof Error ? error.message : null) ||
      detail?.message ||
      detail?.details ||
      "Could not load tracking";
    console.error("Tracking error:", message, detail?.hint ?? "");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
