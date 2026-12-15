import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * DEV ONLY. Places the technician's car at a coordinate so the customer map can
 * be driven with the on-screen joystick on a local development machine.
 *
 * It is the same write the phone beacon makes, into the same table, so the map,
 * the ETA and the distance are computed exactly as they are in production. The
 * route only opens on a local development server with DEV_GEO_JOYSTICK=1, so a
 * deployed build answers 404 here even if the client code ships.
 */
export const dynamic = "force-dynamic";

function enabled() {
  return process.env.NODE_ENV === "development" && process.env.DEV_GEO_JOYSTICK === "1";
}

export async function POST(request: NextRequest) {
  if (!enabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const bookingId = String(body.bookingId || "");
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);

    if (!bookingId) {
      return NextResponse.json({ error: "bookingId is required" }, { status: 400 });
    }
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      return NextResponse.json({ error: "latitude is out of range" }, { status: 400 });
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return NextResponse.json({ error: "longitude is out of range" }, { status: 400 });
    }

    const { data: booking } = await supabaseAdmin
      .from("bookings")
      .select("id, assigned_tech_id, metadata, latitude, longitude")
      .eq("id", bookingId)
      .maybeSingle();

    if (!booking?.assigned_tech_id) {
      return NextResponse.json({ error: "This job has no technician" }, { status: 404 });
    }

    // Bearing is what rotates the car icon; it follows the direction of travel
    // from the previous fix so a joystick move looks like a turn.
    const { data: previous } = await supabaseAdmin
      .from("tech_locations")
      .select("latitude, longitude")
      .eq("tech_id", booking.assigned_tech_id)
      .maybeSingle();

    let heading: number | null = null;
    if (previous) {
      const dLat = latitude - Number(previous.latitude);
      const dLon = longitude - Number(previous.longitude);
      if (Math.abs(dLat) > 1e-9 || Math.abs(dLon) > 1e-9) {
        heading = Math.round(((Math.atan2(dLon, dLat) * 180) / Math.PI + 360) % 360);
      }
    }

    const { error } = await supabaseAdmin
      .from("tech_locations")
      .upsert(
        {
          tech_id: booking.assigned_tech_id,
          booking_id: bookingId,
          latitude,
          longitude,
          heading,
          speed_mps: 12,
          accuracy_m: 5,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "tech_id" }
      );
    if (error) throw error;

    // A joystick that moves the car is a technician who is driving, so the job
    // shows as en route even if nobody pressed the button.
    const nowIso = new Date().toISOString();
    const meta = (booking.metadata || {}) as Record<string, any>;
    const enMs = meta.en_route_at ? new Date(meta.en_route_at).getTime() : NaN;
    const staleDrive = !Number.isFinite(enMs) || Date.now() - enMs > 4 * 60 * 60 * 1000;
    await supabaseAdmin
      .from("bookings")
      .update({
        metadata: {
          ...meta,
          job_phase: "en_route",
          en_route_at: staleDrive ? nowIso : meta.en_route_at,
          track_anchor: { latitude, longitude, at: nowIso },
        },
      })
      .eq("id", bookingId);

    return NextResponse.json(
      { success: true, latitude, longitude, heading },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not move the car";
    console.error("Dev joystick error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
