import { redirect } from "next/navigation";
import { getServerUser } from "./supabase-server";
import { developerAllowedHere, isConsoleRole, roleHome, type StaffRole } from "./roles";
import { canOpenConsoleSection, type AccessLevel, type Permission } from "./rbac";
import { loadStaffAccess } from "./rbac-server";

export interface ConsoleAccess {
  userId: string;
  role: StaffRole;
  accessLevel: AccessLevel;
  permissions: string[];
}

/**
 * Per-section server gate for the console.
 *
 * The layout in app/admin decides whether a role may open the console at all;
 * this decides whether the caller's RBAC permissions open *this* section. It
 * runs in each section's layout, so /admin/site is refused before any of the
 * page renders even when the URL is typed directly.
 *
 * The role, access level and permission set are intentionally uncached: a
 * change has to take effect on the next request.
 */
export async function requireConsoleSection(section: string): Promise<ConsoleAccess> {
  const user = await getServerUser();
  if (!user) {
    redirect(`/login?redirect=${encodeURIComponent(section)}`);
  }

  const { access, error } = await loadStaffAccess(user.id);
  const role = access?.role ?? "";

  if (!access || !isConsoleRole(role)) {
    redirect(roleHome(role));
  }

  if (role === "developer" && !developerAllowedHere()) {
    redirect("/login?error=developer-prod");
  }

  if (!canOpenConsoleSection(access.permissions, section)) {
    redirect(`/admin?denied=${encodeURIComponent(section)}`);
  }

  return {
    userId: access.userId,
    role,
    accessLevel: access.accessLevel,
    permissions: access.permissions,
  };
}

export function hasConsolePermission(access: ConsoleAccess, permission: Permission): boolean {
  return access.permissions.includes(permission);
}
