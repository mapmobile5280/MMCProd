import { isFullAccessRole } from "@/lib/rbac";
import { isStaffRole } from "@/lib/roles";

/**
 * Staff accounts use work email addresses. Google sign-in is customer-only.
 *
 * Normal staff use the company work domain. The admin and developer accounts
 * are the two approved exceptions. Keep this in step with the database trigger
 * in migrations/2026-12-18_staff_identity.sql and rls_policies.sql.
 */
export const STAFF_EMAIL_DOMAIN = "mapmobileco.com";
export const STAFF_EMAIL_EXCEPTIONS = ["admin@mapmobile.admin", "dev@mapmobile.dev"] as const;

export function normalizeEmail(email?: string | null): string {
  return String(email ?? "").trim().toLowerCase();
}

export function isAllowedStaffEmail(email?: string | null): boolean {
  const value = normalizeEmail(email);
  if (!value) return false;
  if ((STAFF_EMAIL_EXCEPTIONS as readonly string[]).includes(value)) return true;
  return /^[a-z0-9._%+-]+@mapmobileco\.com$/.test(value);
}

type ProfileLike = { id: string; role?: string | null };

type AdminClientLike = {
  from: (table: string) => any;
  auth?: { admin?: any };
};

/**
 * A Google sign-in must never keep staff access. Move that profile back to a
 * normal customer, remove its technician credentials, and clear the old auth
 * metadata role so an older client cannot read it.
 */
export async function demoteStaffToCustomer(
  admin: AdminClientLike,
  profile: ProfileLike
): Promise<boolean> {
  if (!isStaffRole(profile.role)) return false;
  // Full-access Admin and Developer accounts are never moved to customer by a
  // sign-in. Their role is managed only by the system admin route.
  if (isFullAccessRole(profile.role)) return false;

  const now = new Date().toISOString();
  const { error } = await admin
    .from("profiles")
    .update({
      role: "customer",
      status: "active",
      staff_removed_at: now,
      access_code: null,
      map_id: null,
      updated_at: now,
    })
    .eq("id", profile.id);

  if (error) {
    throw new Error(error.message || "Could not move the staff account to customer");
  }

  const adminAuth = admin.auth?.admin;
  if (adminAuth?.getUserById && adminAuth?.updateUserById) {
    try {
      const { data } = await adminAuth.getUserById(profile.id);
      const current = (data?.user?.user_metadata || {}) as Record<string, unknown>;
      await adminAuth.updateUserById(profile.id, {
        user_metadata: { ...current, role: "customer" },
      });
    } catch (error) {
      console.error("staff-policy: could not clear auth metadata role", error);
    }
  }

  return true;
}
