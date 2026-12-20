import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { ARRIVAL_RADIUS_MILES, distanceMiles } from "@/lib/tech-tracking";
import {
  VOICE_BUCKET,
  MAX_VOICE_BYTES,
  MAX_VOICE_SECONDS,
  MIN_VOICE_BYTES,
  audioExtension,
  audioTypeOf,
  isAllowedAudioType,
  isSafeVoicePath,
  voiceBody,
} from "@/lib/voice-notes";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Walkie-talkie clips for one job.
 *
 * The clip is stored in a private bucket and the chat row carries only a token,
 * so the same thread that holds text also carries voice. Both directions use
 * this route: the customer holds the button on the tracking screen, the
 * technician holds it in the job sheet. Writing follows the chat's rule - the
 * thread closes when the technician is on site.
 */
const ARCHIVED_PHASES = ["arrived", "in_progress", "completed"];

/**
 * One account may send this many clips in the window. A live conversation fits
 * inside it with room to spare, and the cap keeps one phone from filling the
 * bucket: 15 clips of at most 5 MB is under 75 MB per window.
 */
const VOICE_UPLOADS_PER_WINDOW = 15;
const VOICE_UPLOAD_WINDOW_MS = 10 * 60 * 1000;

type Viewer = { role: "tech" | "customer"; id: string; name: string | null };

type Thread = {
  booking: {
    id: string;
    user_id: string | null;
    assigned_tech_id: string | null;
    status: string;
    metadata: unknown;
    latitude: number | null;
    longitude: number | null;
  };
  archived: boolean;
};

async function viewerFor(request: NextRequest): Promise<Viewer | null> {
  const staff = await requireStaff(request, { permission: "bookings.communicate" });
  if ("session" in staff) {
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("full_name")
      .eq("id", staff.session.userId)
      .maybeSingle();
    return {
      role: "tech",
      id: staff.session.userId,
      name: profile?.full_name ?? null,
    };
  }

  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabase.auth.getUser(header.slice(7).trim());
  if (!data?.user) return null;
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("full_name")
    .eq("id", data.user.id)
    .maybeSingle();
  return { role: "customer", id: data.user.id, name: profile?.full_name ?? null };
}

async function loadThread(bookingId: string): Promise<Thread | null> {
  const { data: booking } = await supabaseAdmin
    .from("bookings")
    .select("id, user_id, assigned_tech_id, status, metadata, latitude, longitude")
    .eq("id", bookingId)
    .maybeSingle();
  if (!booking) return null;

  const phase = String(((booking.metadata || {}) as Record<string, unknown>).job_phase || "");
  let archived =
    ARCHIVED_PHASES.includes(phase) ||
    ["completed", "cancelled"].includes(String(booking.status));

  if (
    !archived &&
    booking.assigned_tech_id &&
    booking.latitude !== null &&
    booking.longitude !== null
  ) {
    const { data: fix } = await supabaseAdmin
      .from("tech_locations")
      .select("latitude, longitude, booking_id")
      .eq("tech_id", booking.assigned_tech_id)
      .maybeSingle();

    if (fix && (!fix.booking_id || fix.booking_id === booking.id)) {
      const miles = distanceMiles(
        Number(fix.latitude),
        Number(fix.longitude),
        Number(booking.latitude),
        Number(booking.longitude)
      );
      if (miles <= ARRIVAL_RADIUS_MILES) archived = true;
    }
  }

  return { booking: booking as Thread["booking"], archived };
}

/**
 * 404, 403 or the pair of things every handler needs.
 *
 * Talking is for the customer and the crew member on this job only. Reading a
 * stored clip is also open to staff, so the office can follow a case in the job
 * console just as it follows the text chat.
 */
async function authorize(
  request: NextRequest,
  bookingId: string,
  readOnly = false
): Promise<{ viewer: Viewer; thread: Thread } | NextResponse> {
  const viewer = await viewerFor(request);
  if (!viewer) {
    return NextResponse.json({ error: "Sign in to use the walkie-talkie" }, { status: 401 });
  }

  const thread = await loadThread(bookingId);
  if (!thread) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  if (viewer.role === "customer") {
    if (thread.booking.user_id !== viewer.id) {
      return NextResponse.json({ error: "This job is not yours" }, { status: 403 });
    }
  } else if (!readOnly && thread.booking.assigned_tech_id !== viewer.id) {
    return NextResponse.json(
      { error: "Only the technician on this job can use the radio." },
      { status: 403 }
    );
  }

  return { viewer, thread };
}

async function ensureBucket() {
  const { error } = await supabaseAdmin.storage.getBucket(VOICE_BUCKET);
  if (!error) return;
  const { error: created } = await supabaseAdmin.storage.createBucket(VOICE_BUCKET, {
    public: false,
  });
  // Two first clips at once both try to make the bucket; the second one is fine.
  if (created && !/already exists/i.test(created.message)) {
    console.warn("Voice bucket could not be created:", created.message);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const allowed = await authorize(request, bookingId);
  if (allowed instanceof NextResponse) return allowed;
  const { viewer, thread } = allowed;

  // The radio is open only while a crew member is driving to the job. Before a
  // technician is assigned there is nobody to talk to, and after arrival the
  // job chat takes over.
  if (!thread.booking.assigned_tech_id) {
    return NextResponse.json(
      { error: "No technician is on the way yet. The radio opens when one is." },
      { status: 409 }
    );
  }

  if (thread.archived) {
    return NextResponse.json(
      { error: "The technician has arrived. The radio is now closed.", archived: true },
      { status: 409 }
    );
  }

  const limit = await checkRateLimit(
    `voice-upload:${viewer.id}`,
    VOICE_UPLOADS_PER_WINDOW,
    VOICE_UPLOAD_WINDOW_MS
  );
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many voice clips. Wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  const contentType = audioTypeOf(request.headers.get("content-type"));
  if (!isAllowedAudioType(contentType)) {
    return NextResponse.json(
      { error: "Only recorded sound clips can be sent." },
      { status: 415 }
    );
  }

  // Refuse an oversized body before it is pulled into memory.
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_VOICE_BYTES) {
    return NextResponse.json(
      { error: "That clip is too long. Keep it under a minute." },
      { status: 413 }
    );
  }

  const buffer = await request.arrayBuffer();
  if (buffer.byteLength < MIN_VOICE_BYTES) {
    return NextResponse.json(
      { error: "That clip is too short. Hold the button while you talk." },
      { status: 400 }
    );
  }
  if (buffer.byteLength > MAX_VOICE_BYTES) {
    return NextResponse.json(
      { error: "That clip is too long. Keep it under a minute." },
      { status: 413 }
    );
  }

  const requestedSeconds =
    Number(request.headers.get("x-duration-seconds")) ||
    Number(new URL(request.url).searchParams.get("seconds")) ||
    0;
  const seconds = Math.min(
    MAX_VOICE_SECONDS,
    Math.max(1, Math.round(Number.isFinite(requestedSeconds) ? requestedSeconds : 0))
  );

  await ensureBucket();

  const path = `${bookingId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${audioExtension(contentType)}`;
  const { error: uploadError } = await supabaseAdmin.storage
    .from(VOICE_BUCKET)
    .upload(path, buffer, { contentType, upsert: false });

  if (uploadError) {
    console.error("Voice clip upload failed:", uploadError.message);
    return NextResponse.json({ error: "Could not send the clip. Try again." }, { status: 500 });
  }

  const { data: inserted, error } = await supabaseAdmin
    .from("booking_messages")
    .insert({
      booking_id: bookingId,
      sender_role: viewer.role,
      sender_id: viewer.id,
      sender_name: viewer.name,
      body: voiceBody(path, seconds),
    })
    .select("id, sender_role, sender_name, body, created_at")
    .single();

  if (error) {
    console.error("Voice message write failed:", error.message);
    // The clip has no chat row to reach it now, so drop it again.
    const { error: removeError } = await supabaseAdmin.storage
      .from(VOICE_BUCKET)
      .remove([path]);
    if (removeError) {
      console.warn("Voice clip cleanup failed:", removeError.message);
    }
    return NextResponse.json({ error: "Could not send the clip. Try again." }, { status: 500 });
  }

  return NextResponse.json(
    { message: inserted },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ bookingId: string }> }
) {
  const { bookingId } = await context.params;
  const allowed = await authorize(request, bookingId, true);
  if (allowed instanceof NextResponse) return allowed;

  const path = new URL(request.url).searchParams.get("path") || "";
  if (!path || !isSafeVoicePath(bookingId, path)) {
    return NextResponse.json({ error: "That clip is not on this job." }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin.storage
    .from(VOICE_BUCKET)
    .createSignedUrl(path, 600);

  if (error || !data?.signedUrl) {
    console.error("Voice clip signing failed:", error?.message);
    return NextResponse.json({ error: "That clip is not available." }, { status: 404 });
  }

  return NextResponse.json(
    { url: data.signedUrl },
    { headers: { "Cache-Control": "no-store" } }
  );
}
