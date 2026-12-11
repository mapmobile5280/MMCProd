import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase-admin";
import { isTechSessionCurrent, verifyTechSessionToken } from "./tech-session";
import { readTechCookie } from "./tech-cookie";
import { isMutatingMethod, isSameOrigin } from "./request-guard";
import { isStaffRole, STAFF_ROLES, type StaffRole } from "./roles";

export type { StaffRole } from "./roles";

export interface StaffSession {
  userId: string;
  role: StaffRole;
}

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

      const role = profile?.role ?? null;
      const isStaff = !profile?.staff_removed_at && isStaffRole(role);

      if (isStaff) {
        const roles = options.roles ?? STAFF_ROLES;
        if (!roles.includes(role!)) {
          return { response: NextResponse.json({ error: "Insufficient role" }, { status: 403 }) };
        }
        return { session: { userId: data.user.id, role: role! } };
      }

      // The browser may hold a customer's Supabase session while the technician
      // hub session lives in its own cookie — a shared shop terminal is exactly
      // that. A non-staff token is not a reason to reject the hub session, so
      // fall through to it; without one, this is a plain customer caller.
      const hasHubSession = Boolean(readTechCookie(req) ?? req.headers.get("x-tech-session"));
      if (!hasHubSession) {
        return { response: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
      }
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
  if (cookieToken && isMutatingMethod(req.method) && !isSameOrigin(req)) {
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
  if (!profile || !isTechSessionCurrent(profile, hubSession)) {
    return { response: NextResponse.json({ error: "Session expired" }, { status: 401 }) };
  }

  const role = isStaffRole(profile.role) ? profile.role : null;

  if (!role) {
    return { response: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
  }

  const roles = options.roles ?? ["admin", "technician"];
  if (!roles.includes(role)) {
    return { response: NextResponse.json({ error: "Insufficient role" }, { status: 403 }) };
  }

  return { session: { userId: hubSession.sub, role } };
}
