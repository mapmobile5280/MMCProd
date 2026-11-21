import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase-admin";
import { verifyTechSessionToken } from "./tech-session";

export type StaffRole = "admin" | "technician";

export interface StaffSession {
  userId: string;
  role: StaffRole;
}

/**
 * Authenticates a staff API call.
 *
 * The routes under /api/admin used to trust ids in the request body, which meant
 * anyone who could reach them could move bookings around. They now require a
 * Supabase access token or a signed technician hub session, and check the role
 * before returning a staff session.
 *
 *   const auth = await requireStaff(req);
 *   if ("response" in auth) return auth.response;
 *   const { userId, role } = auth.session;
 */
export async function requireStaff(
  req: Request,
  options: { roles?: StaffRole[] } = {}
): Promise<{ session: StaffSession } | { response: NextResponse }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";

  if (!token) {
    // Map-ID technicians do not have a Supabase session. They receive a
    // short-lived signed token from /api/technician/session instead.
    const hubSession = verifyTechSessionToken(
      req.headers.get("x-tech-session")
    );
    if (!hubSession) {
      return { response: NextResponse.json({ error: "Missing staff session" }, { status: 401 }) };
    }
    if (options.roles && !options.roles.includes(hubSession.role)) {
      return { response: NextResponse.json({ error: "Insufficient role" }, { status: 403 }) };
    }
    return { session: { userId: hubSession.sub, role: hubSession.role } };
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) {
    const hubSession = verifyTechSessionToken(
      req.headers.get("x-tech-session")
    );
    if (
      hubSession &&
      (!options.roles || options.roles.includes(hubSession.role))
    ) {
      return { session: { userId: hubSession.sub, role: hubSession.role } };
    }
    return { response: NextResponse.json({ error: "Invalid or expired session" }, { status: 401 }) };
  }

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .maybeSingle();

  if (profileError) {
    return { response: NextResponse.json({ error: "Could not verify staff role" }, { status: 500 }) };
  }

  const role = profile?.role as StaffRole | undefined;
  if (role !== "admin" && role !== "technician") {
    return { response: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
  }

  if (options.roles && !options.roles.includes(role)) {
    return { response: NextResponse.json({ error: "Insufficient role" }, { status: 403 }) };
  }

  return { session: { userId: data.user.id, role } };
}
