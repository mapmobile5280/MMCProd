import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { MAX_PHOTOS, readInstallView, withInstallView } from "@/lib/install-view";

/**
 * Saves the installer note and photo order for a job card. The map is public,
 * so the route checks the admin role before touching the booking.
 */
export async function POST(request: Request) {
  const staff = await requireStaff(request, { permission: "install_views.manage" });
  if ("response" in staff) return staff.response;

  const body = (await request.json().catch(() => null)) as
    | { bookingId?: string; notes?: string; photos?: unknown }
    | null;

  const bookingId = body?.bookingId;
  if (!bookingId) {
    return NextResponse.json({ error: "bookingId is required" }, { status: 400 });
  }

  const photos = Array.isArray(body?.photos)
    ? body!.photos
        .filter((photo): photo is string => typeof photo === "string")
        .filter((photo) => /^https?:\/\//.test(photo))
        .slice(0, MAX_PHOTOS)
    : [];

  const { data: booking, error } = await supabaseAdmin
    .from("bookings")
    .select("id, metadata")
    .eq("id", bookingId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!booking) {
    return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  }

  const view = {
    notes:
      typeof body?.notes === "string" ? body.notes.slice(0, 1200) : undefined,
    photos,
  };
  const metadata = withInstallView(booking.metadata, view);

  const { error: updateError } = await supabaseAdmin
    .from("bookings")
    .update({ metadata })
    .eq("id", bookingId);

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  return NextResponse.json({ installView: readInstallView({ metadata }) });
}
