import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { createClient } from "@supabase/supabase-js";
import { ensureTrackingToken } from "@/lib/tracking-token";
import { isDemoBooking } from "@/lib/seeded-jobs";
import { trackingStatus } from "@/lib/tech-tracking";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Issues (or returns) the public tracking link for one job.
 *
 * Owners can share their own job; staff can share any job from the office. The
 * link is unguessable and revocable — see tracking-token.ts — so it can travel
 * by text message.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;

  const staff = await requireStaff(request, { permission: "bookings.track" });
  let isStaff = false;
  let viewerId: string | null = null;

  if ("session" in staff) {
    isStaff = true;
    viewerId = staff.session.userId;
  } else {
    const header = request.headers.get("authorization") || "";
    if (!header.toLowerCase().startsWith("bearer ")) {
      return NextResponse.json({ error: "Sign in to share this job" }, { status: 401 });
    }
    const { data } = await supabase.auth.getUser(header.slice(7).trim());
    if (!data?.user) {
      return NextResponse.json({ error: "Sign in to share this job" }, { status: 401 });
    }
    viewerId = data.user.id;
  }

  const { data: booking } = await supabase
    .from("bookings")
    .select("id, user_id, status, tracking_token, metadata")
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }
  // Never mint a link for a demo job: a customer would be sent to a car that
  // never drove.
  if (isDemoBooking(booking)) {
    return NextResponse.json(
      { error: "Live tracking is not available for this job" },
      { status: 404 }
    );
  }
  if (!isStaff && booking.user_id !== viewerId) {
    return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
  }

  // A share link is useful only while the technician is actually on the way.
  // Before the drive starts, or once they have arrived, there is no live map
  // to share.
  const metadata = (booking.metadata || {}) as Record<string, any>;
  const tracking = trackingStatus({
    phase: metadata.job_phase,
    status: booking.status,
    enRouteAt: metadata.en_route_at,
  });
  if (tracking.state !== "live") {
    return NextResponse.json(
      { error: "Live tracking is only available while your technician is on the way." },
      { status: 409 }
    );
  }

  const token = await ensureTrackingToken(bookingId);
  if (!token) {
    return NextResponse.json({ error: "Could not create a tracking link" }, { status: 500 });
  }

  // Behind the hosting proxy nextUrl.origin is the internal address, so the
  // public origin comes from the forwarded headers first.
  const proto = request.headers.get("x-forwarded-proto") || "https";
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const origin = host ? `${proto}://${host}` : request.nextUrl.origin;
  return NextResponse.json(
    { token, url: `${origin}/t/${token}` },
    { headers: { "Cache-Control": "no-store" } }
  );
}
