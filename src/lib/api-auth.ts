import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase-admin";
import { isTechSessionCurrent, verifyTechSessionToken } from "./tech-session";
import { readTechCookie } from "./tech-cookie";
import { isMutatingMethod, isSameOrigin } from "./request-guard";
import { developerAllowedHere, isStaffRole, type StaffRole } from "./roles";
import { hasAllPermissions, type AccessLevel, type Permission } from "./rbac";
import { loadStaffAccess } from "./rbac-server";

export type { StaffRole } from "./roles";

export interface StaffSession {
  userId: string;
  role: StaffRole;
  accessLevel: AccessLevel;
  permissions: string[];
}

/** Staff who may act on another installer's job (dispatch, override or full admin). */
export function canActForOtherStaff(session: Pick<StaffSession, "permissions">): boolean {
  return ["jobs.manage", "jobs.override", "system.admin"].some((permission) =>
    session.permissions.includes(permission)
  );
}

export interface StaffAuthOptions {
  /** Permission(s) the caller must hold at their current access level. */
  permission?: Permission | Permission[];
  /** Legacy role allow-list, kept for any caller that still needs it. */
  roles?: StaffRole[];
}

function deniedPermission() {
  return NextResponse.json(
    { error: "This action needs a higher staff role" },
    { status: 403 }
  );
}

function checkAccess(
  access: { userId: string; role: string; accessLevel: AccessLevel; permissions: string[] },
  options: StaffAuthOptions
): { session: StaffSession } | { response: NextResponse } {
  if (!isStaffRole(access.role)) return { response: deniedPermission() };

  if (access.role === "developer" && !developerAllowedHere()) {
    return {
      response: NextResponse.json(
        { error: "The developer account does not work on production" },
        { status: 403 }
      ),
    };
  }

  if (options.roles && !options.roles.includes(access.role)) {
    return { response: NextResponse.json({ error: "Insufficient role" }, { status: 403 }) };
  }

  const required = options.permission
    ? Array.isArray(options.permission)
      ? options.permission
      : [options.permission]
    : [];

  if (required.length > 0 && !hasAllPermissions(access.permissions, required)) {
    return { response: deniedPermission() };
  }

  return {
    session: {
      userId: access.userId,
      role: access.role,
      accessLevel: access.accessLevel,
      permissions: access.permissions,
    },
  };
}

/**
 * Authenticates a staff API call and enforces the RBAC permission check.
 *
 * Two credentials are accepted:
 *   - a Supabase access token (`Authorization: Bearer …`);
 *   - a signed technician hub session, read from an HttpOnly cookie (the
 *     legacy `x-tech-session` header is still accepted for one release).
 *
 * The caller must pass the permission(s) for the tool the route exposes:
 *
 *   const auth = await requireStaff(req, { permission: "staff.create" });
 *   if ("response" in auth) return auth.response;
 */
export async function requireStaff(
  req: Request,
  options: StaffAuthOptions = {}
): Promise<{ session: StaffSession } | { response: NextResponse }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";

  if (token) {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user) {
      const { access, error: accessError } = await loadStaffAccess(data.user.id);
      if (accessError) {
        return { response: NextResponse.json({ error: "Could not verify staff role" }, { status: 500 }) };
      }

      if (access) {
        return checkAccess(access, options);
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
    .select("role, session_version, staff_removed_at, access_level")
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

  const { access, error: accessError } = await loadStaffAccess(hubSession.sub);
  if (accessError) {
    return { response: NextResponse.json({ error: "Could not verify staff role" }, { status: 500 }) };
  }
  if (!access) {
    return { response: NextResponse.json({ error: "Staff access required" }, { status: 403 }) };
  }

  return checkAccess(access, options);
}
