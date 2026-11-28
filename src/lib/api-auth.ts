import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase-admin";
import { verifyTechSessionToken } from "./tech-session";
import { readTechCookie } from "./tech-cookie";
import { isSameOrigin } from "./request-guard";

export type StaffRole = "admin" | "technician";

export interface StaffSession {
  userId: string;
  role: StaffRole;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Authenticates a staff API call.
 *
 * Two credentials are accepted:
 *   - a Supabase access token (`Authorization: Bearer …`), used by signed-in
 *     admins and technicians;
 *   - a signed technician hub session, now read from an HttpOnly cookie. The
 *     legacy `x-tech-session` header is still honoured for one release so a
 *     cached client cannot lock a technician out mid-shift.
 *
 * The route always re-verifies: `proxy.ts` only performs a coarse preflight, so
 * authorization belongs here, next to the data.
 *
 *   const auth = await requireStaff(req, { roles: ["technician"] });
 *   if ("response" in auth) return auth.response;
 */
export async function requireStaff(
  req: Request,
  options: { roles?: StaffRole[] } = {}
): Promise<{ session: StaffSession } | { response: NextResponse }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";

  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user) {
      const { data: profile, error: profileError } = await supabaseAdmin
        .from("profiles")
        .select("role, staff_removed_at")
        .eq("id", data.user.id)
        .maybeSingle();

      if (profileError) {
        return { response: NextResponse.json({ error: "Could not verify staff role" }, { status: 500 }) };
      }

      const role = profile?.role as StaffRole | undefined;
      if (profile?.staff_removed_at || (role !== "admin" && role !== "technician")) {
        return { response: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
      }

      const roles = options.roles ?? ["admin", "technician"];
      if (!roles.includes(role)) {
        return { response: NextResponse.json({ error: "Insufficient role" }, { status: 403 }) };
      }

      return { session: { userId: data.user.id, role } };
    }
  }

  const cookieToken = readTechCookie(req);
  const hubToken = cookieToken ?? req.headers.get("x-tech-session");
  const hubSession = verifyTechSessionToken(hubToken);
  if (!hubSession) {
    return { response: NextResponse.json({ error: "Missing staff session" }, { status: 401 }) };
  }

  // A cookie is sent automatically by the browser, so a hub session carried in
  // one needs the same-origin check that header auth never needed.
  if (cookieToken && MUTATING_METHODS.has(req.method) && !isSameOrigin(req)) {
    return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("role, session_version, staff_removed_at")
    .eq("id", hubSession.sub)
    .maybeSingle();

  if (profileError) {
    return { response: NextResponse.json({ error: "Could not verify staff role" }, { status: 500 }) };
  }

  // Revocation: a session minted before the counter was bumped is dead, and a
  // technician who has been removed from staff loses access immediately.
  if (
    !profile ||
    profile.staff_removed_at ||
    Number(profile.session_version ?? 0) !== hubSession.ver
  ) {
    return { response: NextResponse.json({ error: "Session expired" }, { status: 401 }) };
  }

  const role = (profile.role === "admin" || profile.role === "technician")
    ? (profile.role as StaffRole)
    : null;

  if (!role) {
    return { response: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
  }

  const roles = options.roles ?? ["admin", "technician"];
  if (!roles.includes(role)) {
    return { response: NextResponse.json({ error: "Insufficient role" }, { status: 403 }) };
  }

  return { session: { userId: hubSession.sub, role } };
}
