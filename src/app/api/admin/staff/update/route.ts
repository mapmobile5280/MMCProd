import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isSameOrigin, isMutatingMethod } from "@/lib/request-guard";
import {
  isStaffAccountRole,
  isStaffRole,
  roleLabel,
  ROLE_SENIORITY,
  SUSPENDED_ROLE,
} from "@/lib/roles";
import { normalizeAccessLevel, type AccessLevel } from "@/lib/rbac";

/**
 * Update an existing staff member's role, access level or archive flag.
 * Requires the `staff.manage` permission. Changing an Admin or Developer
 * account needs `system.admin` (full-access roles only).
 */
export async function POST(request: Request) {
  if (isMutatingMethod(request.method) && !isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const auth = await requireStaff(request, { permission: "staff.manage" });
  if ("response" in auth) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    userId?: string;
    role?: string;
    access_level?: number | string;
    remove?: boolean;
  } | null;

  if (!body?.userId) {
    return NextResponse.json({ error: "Missing userId" }, { status: 400 });
  }
  if (body.userId === auth.session.userId) {
    return NextResponse.json(
      { error: "You cannot change your own role or access level." },
      { status: 400 }
    );
  }

  const { data: target, error: targetError } = await supabaseAdmin
    .from("profiles")
    .select("id, role, access_level, staff_removed_at, email")
    .eq("id", body.userId)
    .maybeSingle();

  if (targetError) {
    return NextResponse.json({ error: targetError.message }, { status: 500 });
  }
  if (!target) {
    return NextResponse.json({ error: "Staff profile not found" }, { status: 404 });
  }
  if (!isStaffAccountRole(target.role)) {
    return NextResponse.json(
      { error: "Customer accounts stay customers. Create a new staff account instead." },
      { status: 403 }
    );
  }

  const actorIsSystemAdmin = auth.session.permissions.includes("system.admin");
  const targetIsProtected = target.role === "admin" || target.role === "developer";
  if (targetIsProtected && !actorIsSystemAdmin) {
    return NextResponse.json(
      { error: "Only Admin or Developer can change this account." },
      { status: 403 }
    );
  }

  if (body.role === "admin" || body.role === "developer") {
    return NextResponse.json(
      { error: "The Admin and Developer roles are reserved and cannot be assigned here." },
      { status: 403 }
    );
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (body.role !== undefined) {
    const newRole = String(body.role);
    if (newRole !== SUSPENDED_ROLE && !isStaffRole(newRole)) {
      return NextResponse.json({ error: "Unknown staff role" }, { status: 400 });
    }
    if ((newRole === "admin" || newRole === "developer") && !actorIsSystemAdmin) {
      return NextResponse.json(
        { error: "Only Admin or Developer can assign that role." },
        { status: 403 }
      );
    }
    const actorRank = ROLE_SENIORITY[auth.session.role] ?? 0;
    const targetRank = ROLE_SENIORITY[newRole] ?? 0;
    if (!actorIsSystemAdmin && targetRank > actorRank) {
      return NextResponse.json(
        { error: "You cannot assign a role above your own." },
        { status: 403 }
      );
    }
    updates.role = newRole;
  }

  if (body.access_level !== undefined) {
    const level = Number(body.access_level);
    if (level !== 1 && level !== 2 && level !== 3) {
      return NextResponse.json({ error: "Access level must be 1, 2 or 3." }, { status: 400 });
    }
    updates.access_level = level as AccessLevel;
  }

  if (body.remove === true) {
    updates.staff_removed_at = new Date().toISOString();
    if (updates.role === undefined) {
      // Archiving only marks removal; the role stays on record for the archive.
      delete updates.role;
    }
  }

  if (Object.keys(updates).length === 1) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  const { data: updated, error } = await supabaseAdmin
    .from("profiles")
    .update(updates)
    .eq("id", body.userId)
    .select("id, role, access_level, staff_removed_at, map_id, email, access_code")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json(
    {
      ok: true,
      profile: updated,
      roleLabel: roleLabel(String(updated?.role ?? target.role)),
      accessLevel: normalizeAccessLevel(updated?.access_level ?? target.access_level),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
