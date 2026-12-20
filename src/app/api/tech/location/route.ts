import { NextResponse } from "next/server";
import { canActForOtherStaff, requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";
import { refreshRoutePlan } from "@/lib/route-refresh";
import { distanceMiles, MOVEMENT_MIN_METERS, type TrackAnchor } from "@/lib/tech-tracking";

/**
 * Ingest one GPS fix from the technician app.
 *
 * Rows are upserted by tech_id, so the table holds the latest position rather
 * than a trail: a fix that arrives late cannot drag the map backwards, because
 * an older timestamp never overwrites a newer one. Reads for the customer map
 * are cheap and always current.
 *
 * Auth: staff session (technician hub session or Supabase token). A tech may
 * only post their own position; an admin may post on behalf of a tech.
 */
export async function POST(request: Request) {
  const auth = await requireStaff(request, { permission: "tech.location" });
  if ("response" in auth) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const bookingId: string | null = body.bookingId || null;
    const techId: string = body.techId || auth.session.userId;

    if (!canActForOtherStaff(auth.session) && techId !== auth.session.userId) {
      return NextResponse.json(
        { error: "You can only report your own location." },
        { status: 403 }
      );
    }

    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      return NextResponse.json({ error: "latitude is out of range" }, { status: 400 });
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return NextResponse.json({ error: "longitude is out of range" }, { status: 400 });
    }

    // A booking id must belong to this tech, otherwise a position could be
    // attached to someone else's job and shown to the wrong customer.
    if (bookingId) {
      const { data: booking } = await supabaseAdmin
        .from("bookings")
        .select("id, assigned_tech_id, metadata, status, latitude, longitude")
        .eq("id", bookingId)
        .maybeSingle();

      if (!booking || booking.assigned_tech_id !== techId) {
        return NextResponse.json(
          { error: "That job is not assigned to you." },
          { status: 403 }
        );
      }
    }

    const { data: existing } = await supabaseAdmin
      .from("tech_locations")
      .select("booking_id, updated_at")
      .eq("tech_id", techId)
      .maybeSingle();

    const numeric = (value: unknown) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };

    const row = {
      tech_id: techId,
      booking_id: bookingId,
      latitude,
      longitude,
      heading: numeric(body.heading),
      speed_mps: numeric(body.speedMps ?? body.speed),
      accuracy_m: numeric(body.accuracyM ?? body.accuracy),
      updated_at: new Date().toISOString(),
    };

    // Never move the map backwards: ignore a fix that is older than the one on
    // file (a buffered update can arrive after a newer one).
    if (existing?.updated_at && new Date(existing.updated_at) > new Date(row.updated_at)) {
      return NextResponse.json({ success: true, ignored: "stale fix" });
    }

    const { error } = await supabaseAdmin
      .from("tech_locations")
      .upsert(row, { onConflict: "tech_id" });

    if (error) throw error;

    // The customer should only start seeing a moving map once the tech is
    // actually driving to them, so the first fix against a job flips the phase.
    // While en route, record the last time the vehicle actually moved: a phone
    // that keeps reporting the same spot is parked, not driving, and the
    // customer map turns that into an explicit error after two minutes.
    if (bookingId) {
      const { data: current } = await supabaseAdmin
        .from("bookings")
        .select("metadata, latitude, longitude")
        .eq("id", bookingId)
        .maybeSingle();
      const meta = (current?.metadata || {}) as Record<string, any>;
      const phase = meta.job_phase;
      let nextMeta = meta;
      let changed = false;
      let startedDrive = false;

      if (!phase || phase === "assigned") {
        startedDrive = true;
        nextMeta = {
          ...nextMeta,
          job_phase: "en_route",
          en_route_at: nextMeta.en_route_at || row.updated_at,
        };
        changed = true;
      }

      const anchor = nextMeta.track_anchor as TrackAnchor | undefined;
      const anchorLat = Number(anchor?.latitude);
      const anchorLon = Number(anchor?.longitude);
      const hasAnchor =
        anchor?.latitude !== null &&
        anchor?.latitude !== undefined &&
        anchor?.longitude !== null &&
        anchor?.longitude !== undefined &&
        Number.isFinite(anchorLat) &&
        Number.isFinite(anchorLon);
      const movedMeters = hasAnchor
        ? distanceMiles(anchorLat, anchorLon, latitude, longitude) * 1609.34
        : Number.POSITIVE_INFINITY;

      if ((startedDrive || nextMeta.job_phase === "en_route") && movedMeters >= MOVEMENT_MIN_METERS) {
        nextMeta = {
          ...nextMeta,
          track_anchor: { latitude, longitude, at: row.updated_at },
        };
        changed = true;
      }

      if (changed) {
        await supabaseAdmin
          .from("bookings")
          .update({
            metadata: nextMeta,
            ...(startedDrive ? { updated_at: row.updated_at } : {}),
          })
          .eq("id", bookingId);
      }

      // Traffic changes during a drive, so the frozen route is re-priced here —
      // from an authenticated fix, guarded by phase, age and a per-job attempt
      // limit — rather than from any public page load.
      const destLat = Number(current?.latitude);
      const destLon = Number(current?.longitude);
      await refreshRoutePlan({
        bookingId,
        phase: "en_route",
        metadata: current?.metadata || {},
        fix: { latitude, longitude },
        destination: {
          latitude: current?.latitude == null || !Number.isFinite(destLat) ? null : destLat,
          longitude: current?.longitude == null || !Number.isFinite(destLon) ? null : destLon,
        },
      });
    }

    // One audit line per job, not per ping: a fix every 30 s would bury the log.
    if (bookingId && existing?.booking_id !== bookingId) {
      await logAudit({
        client: supabaseAdmin,
        performedBy: techId,
        action: "UPDATE_STATUS",
        entityType: "booking",
        entityId: bookingId,
        metadata: {
          type: "tech_location_started",
          tech_id: techId,
          at: row.updated_at,
        },
      });
    }

    return NextResponse.json({
      success: true,
      updatedAt: row.updated_at,
      tracking: bookingId ? true : false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save location";
    console.error("Tech location error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
