import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { createTechSessionToken, verifyTechSessionToken } from "@/lib/tech-session";
import {
  clearedTechSessionCookie,
  readTechCookie,
  techSessionCookie,
} from "@/lib/tech-cookie";
import { guardPaymentRequest } from "@/lib/payment-guard";
import { rateLimit } from "@/lib/request-guard";
import { loadStaffAccess } from "@/lib/rbac-server";
import { isStaffRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Exchange a technician map ID / access code for a signed hub session.
 *
 * The token is returned in an HttpOnly cookie, never in the JSON body: keeping
 * it out of JavaScript is the point of moving off localStorage. The body carries
 * only what the hub needs to render a name and a map ID.
 */
export async function POST(request: Request) {
  // The hub unlocks with a short access code, so the attempt rate is the only
  // thing standing between that code and a brute-force script.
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

  // Per-map-ID attempt limit, so guessing against one technician is bounded even
  // when the attempts come from many addresses.
  const perMap = rateLimit(`technician-session-map:${mapId}`, 8, 15 * 60_000);
  if (!perMap.ok) {
    return NextResponse.json(
      { error: "Too many attempts for this MAP ID. Try again later." },
      { status: 429, headers: { "Retry-After": String(perMap.retryAfter) } }
    );
  }

  const { data: profile, error } = await supabaseAdmin
    .from("profiles")
    .select("id, full_name, role, map_id, access_code, session_version, staff_removed_at")
    .eq("map_id", mapId)
    .eq("access_code", accessCode)
    .maybeSingle();

  if (error || !profile || profile.staff_removed_at || !isStaffRole(profile.role)) {
    return NextResponse.json(
      { error: "Invalid credentials or unauthorized" },
      { status: 401 }
    );
  }

  const { access } = await loadStaffAccess(profile.id);
  if (!access || !access.permissions.includes("tech.access") || !isStaffRole(access.role)) {
    return NextResponse.json(
      { error: "Invalid credentials or unauthorized" },
      { status: 401 }
    );
  }

  const signed = createTechSessionToken({
    sub: profile.id,
    role: access.role,
    mapId: profile.map_id || "ADMIN",
    ver: Number(profile.session_version ?? 0),
  });

  if (!signed) {
    return NextResponse.json(
      { error: "Technician sessions are not configured on the server." },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      expiresAt: signed.expiresAt,
      technician: {
        id: profile.id,
        name: profile.full_name || "Technician",
        role: profile.role,
        mapId: profile.map_id || "ADMIN",
      },
    },
    {
      headers: {
        ...NO_STORE,
        "Set-Cookie": techSessionCookie(signed.token, signed.expiresAt),
      },
    }
  );
}

/**
 * Hydrates the hub from the cookie alone. Without this a technician opening the
 * hub on a device with a valid session but no local storage would be shown the
 * login form even though every API call would have succeeded.
 */
export async function GET(request: Request) {
  const token = readTechCookie(request) ?? request.headers.get("x-tech-session");
  const payload = verifyTechSessionToken(token);
  if (!payload) {
    return NextResponse.json({ error: "No active session" }, { status: 401, headers: NO_STORE });
  }

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("id, full_name, role, map_id, session_version, staff_removed_at")
    .eq("id", payload.sub)
    .maybeSingle();

  if (
    !profile ||
    profile.staff_removed_at ||
    Number(profile.session_version ?? 0) !== payload.ver
  ) {
    return NextResponse.json(
      { error: "Session expired" },
      { status: 401, headers: { ...NO_STORE, "Set-Cookie": clearedTechSessionCookie() } }
    );
  }

  const { access } = await loadStaffAccess(profile.id);
  if (!access || !access.permissions.includes("tech.access")) {
    return NextResponse.json(
      { error: "Session expired" },
      { status: 401, headers: { ...NO_STORE, "Set-Cookie": clearedTechSessionCookie() } }
    );
  }

  return NextResponse.json(
    {
      expiresAt: payload.exp,
      technician: {
        id: profile.id,
        name: profile.full_name || "Technician",
        role: profile.role,
        mapId: profile.map_id || "ADMIN",
      },
    },
    { headers: NO_STORE }
  );
}

/** Sign out: the cookie is the session, so clearing it ends the session. */
export async function DELETE() {
  return NextResponse.json(
    { success: true },
    { headers: { ...NO_STORE, "Set-Cookie": clearedTechSessionCookie() } }
  );
}
