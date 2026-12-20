import { supabaseAdmin } from "./supabase-admin";
import { isStaffRole } from "./roles";
import {
  isFullAccessRole,
  normalizeAccessLevel,
  PERMISSIONS,
  type StaffAccess,
} from "./rbac";

/**
 * Resolve a staff member's live role, access level and permission set.
 *
 * Nothing is cached here: a role or access-level change must take effect on the
 * next request. The `role_permissions` table decides which permissions a role
 * has and the lowest access level (1-3) needed to use each one.
 */
export async function loadStaffAccess(
  userId: string,
  db: typeof supabaseAdmin = supabaseAdmin
): Promise<{ access: StaffAccess | null; error?: string }> {
  const { data: profile, error: profileError } = await db
    .from("profiles")
    .select("role, access_level, staff_removed_at, status")
    .eq("id", userId)
    .maybeSingle();

  if (profileError) return { access: null, error: profileError.message };
  if (
    !profile ||
    profile.staff_removed_at ||
    profile.status === "inactive" ||
    !isStaffRole(profile.role)
  ) {
    return { access: null };
  }

  const role = profile.role;
  const accessLevel = normalizeAccessLevel(profile.access_level);

  if (isFullAccessRole(role)) {
    return {
      access: { userId, role, accessLevel, permissions: [...PERMISSIONS] },
    };
  }

  const { data: grants, error: grantError } = await db
    .from("role_permissions")
    .select("permission_key, min_level")
    .eq("role", role);

  if (grantError) return { access: null, error: grantError.message };

  const permissions = (grants ?? [])
    .filter((row) => Number(row.min_level ?? 1) <= accessLevel)
    .map((row) => String(row.permission_key));

  return { access: { userId, role, accessLevel, permissions } };
}
