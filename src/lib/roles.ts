/**
 * The app's role model in one place.
 *
 * Customers and staff share the same login page but not the same access: staff
 * are Supabase accounts whose profile role is one of STAFF_ROLES. The actual
 * permissions for a role and access level live in the RBAC tables; this module
 * keeps labels, ordering and the console landing rule.
 */

export const STAFF_ROLES = [
  "technician",
  "salesperson",
  "manager",
  "supervisor",
  "operations",
  "admin_operations",
  "admin",
  "developer",
] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

/**
 * Roles offered in the Create Staff form, from entry level to the highest
 * operational role. Admin and Developer are reserved accounts and cannot be
 * created or assigned from the staff screens.
 */
export const CREATABLE_STAFF_ROLES = [
  "technician",
  "salesperson",
  "manager",
  "supervisor",
  "operations",
  "admin_operations",
] as const;

export type CreatableStaffRole = (typeof CREATABLE_STAFF_ROLES)[number];

export const CUSTOMER_ROLE = "customer";
export const SUSPENDED_ROLE = "suspended";

export type AppRole = typeof CUSTOMER_ROLE | StaffRole | typeof SUSPENDED_ROLE;

export const ROLE_LABELS: Record<string, string> = {
  [CUSTOMER_ROLE]: "Customer",
  technician: "Installer (Tech)",
  salesperson: "Sales",
  manager: "Manager",
  supervisor: "Supervisor",
  operations: "Operations",
  admin_operations: "Admin Operations",
  admin: "Admin",
  developer: "Developer",
  [SUSPENDED_ROLE]: "Suspended",
};

/** Badge colours for the staff table; kept in one map so roles look consistent. */
export const ROLE_BADGE_CLASS: Record<string, string> = {
  admin: "bg-primary text-white shadow-[0_0_15px_rgba(0,102,255,0.2)]",
  developer: "bg-fuchsia-600 text-white shadow-[0_0_15px_rgba(192,38,211,0.2)]",
  operations: "bg-cyan-600 text-white shadow-[0_0_15px_rgba(8,145,178,0.2)]",
  admin_operations: "bg-indigo-600 text-white shadow-[0_0_15px_rgba(79,70,229,0.2)]",
  supervisor: "bg-violet-600 text-white shadow-[0_0_15px_rgba(124,58,237,0.2)]",
  manager: "bg-emerald-600 text-white shadow-[0_0_15px_rgba(5,150,105,0.2)]",
  salesperson: "bg-amber-600 text-white shadow-[0_0_15px_rgba(217,119,6,0.2)]",
  technician: "bg-blue-600 text-white shadow-[0_0_15px_rgba(37,99,235,0.2)]",
  [SUSPENDED_ROLE]: "bg-red-600 text-white shadow-[0_0_15px_rgba(220,38,38,0.2)]",
};

/** Seniority order for staff creation and role changes. */
export const ROLE_SENIORITY: Record<string, number> = {
  customer: 0,
  technician: 1,
  salesperson: 2,
  manager: 3,
  supervisor: 4,
  operations: 5,
  admin_operations: 6,
  admin: 7,
  developer: 8,
  suspended: 0,
};

export function roleLabel(role?: string | null): string {
  if (!role) return ROLE_LABELS[CUSTOMER_ROLE];
  return ROLE_LABELS[role] ?? role.charAt(0).toUpperCase() + role.slice(1);
}

export function isStaffRole(role?: string | null): role is StaffRole {
  return !!role && (STAFF_ROLES as readonly string[]).includes(role);
}

export function isCreatableStaffRole(role?: string | null): role is CreatableStaffRole {
  return !!role && (CREATABLE_STAFF_ROLES as readonly string[]).includes(role);
}

/** Staff accounts, including suspended staff. Customers are never staff. */
export function isStaffAccountRole(role?: string | null): boolean {
  return isStaffRole(role) || role === SUSPENDED_ROLE;
}

/**
 * The developer role is for local development only. Production is run by the
 * admin account, so the developer account cannot sign in or call staff APIs
 * when the app runs as a production build.
 */
export function developerAllowedHere(): boolean {
  return process.env.NODE_ENV !== "production";
}

/**
 * Roles that may open the staff console at /admin. Installers work in the tech
 * hub instead, and customers stay on their own dashboard.
 */
export const CONSOLE_ROLES: StaffRole[] = [
  "salesperson",
  "manager",
  "supervisor",
  "operations",
  "admin_operations",
  "admin",
  "developer",
];

export function isConsoleRole(role?: string | null): role is StaffRole {
  return !!role && CONSOLE_ROLES.includes(role as StaffRole);
}

/** Where a role belongs after signing in. */
export function roleHome(role?: string | null): string {
  if (isConsoleRole(role)) return "/admin";
  if (role === "technician") return "/technician";
  return "/dashboard";
}

/**
 * PostgREST filter for "not staff", used where a list means customers. Suspended
 * accounts are excluded too: they are not shopping any more.
 */
export const NON_CUSTOMER_ROLE_FILTER = `(${[
  ...STAFF_ROLES,
  SUSPENDED_ROLE,
]
  .map((role) => `"${role}"`)
  .join(",")})`;

/** Roles the staff table lists: everyone who works here, plus suspended. */
export const STAFF_TABLE_ROLES: string[] = [...STAFF_ROLES, SUSPENDED_ROLE];
