import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { createTechSessionToken } from "@/lib/tech-session";
import { guardPaymentRequest } from "@/lib/payment-guard";

export const dynamic = "force-dynamic";

/**
 * Exchange a technician map ID / access code for a short-lived signed hub
 * session. This keeps the access code out of subsequent API calls.
 */
export async function POST(request: Request) {
  // The hub unlocks with a 4-digit access code, so the attempt rate is the
  // only thing standing between that code and a brute-force script.
  const blocked = await guardPaymentRequest(request, {
    bucket: "technician-session",
    limit: 10,
    windowMs: 5 * 60_000,
  });
  if (blocked) return blocked;

  const body = await request.json().catch(() => ({}));
  const mapId = String(body?.mapId || "").trim().toUpperCase();
  const accessCode = String(body?.accessCode || "").trim();

  if (!mapId || !accessCode) {
    return NextResponse.json(
      { error: "MAP ID and access code are required." },
      { status: 400 }
    );
  }

  const { data: profile, error } = await supabaseAdmin
    .from("profiles")
    .select("id, full_name, role, map_id, access_code")
    .eq("map_id", mapId)
    .eq("access_code", accessCode)
    .maybeSingle();

  if (
    error ||
    !profile ||
    (profile.role !== "admin" && profile.role !== "technician")
  ) {
    return NextResponse.json(
      { error: "Invalid credentials or unauthorized" },
      { status: 401 }
    );
  }

  const signed = createTechSessionToken({
    sub: profile.id,
    role: profile.role,
    mapId: profile.map_id || "ADMIN",
  });

  if (!signed) {
    return NextResponse.json(
      { error: "Technician sessions are not configured on the server." },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      token: signed.token,
      expiresAt: signed.expiresAt,
      technician: {
        id: profile.id,
        name: profile.full_name || "Technician",
        role: profile.role,
        mapId: profile.map_id || "ADMIN",
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
