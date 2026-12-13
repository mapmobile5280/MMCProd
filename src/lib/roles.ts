/**
 * The app's role model in one place.
 *
 * Customers and staff share the same login page but not the same access: staff
 * are Supabase accounts whose profile role is one of STAFF_ROLES, and each role
 * lands in the part of the app it works in. Technicians are staff too, but the
 * technician tools keep their own MAP ID + access code login (see
 * /api/technician/session), so a technician never has to use this page.
 */

export const STAFF_ROLES = [
  "admin",
  "manager",
  "executive",
  "hr",
  "salesperson",
  "technician",
] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export const CUSTOMER_ROLE = "customer";
export const SUSPENDED_ROLE = "suspended";

export type AppRole = typeof CUSTOMER_ROLE | StaffRole | typeof SUSPENDED_ROLE;

export const ROLE_LABELS: Record<string, string> = {
  [CUSTOMER_ROLE]: "Customer",
  admin: "Administrator",
  manager: "Manager",
  executive: "Executive",
  hr: "HR",
  salesperson: "Salesperson",
  technician: "Technician",
  [SUSPENDED_ROLE]: "Suspended",
};

/** Badge colours for the staff table; kept in one map so roles look consistent. */
export const ROLE_BADGE_CLASS: Record<string, string> = {
  admin: "bg-primary text-white shadow-[0_0_15px_rgba(0,102,255,0.2)]",
  manager: "bg-emerald-600 text-white shadow-[0_0_15px_rgba(5,150,105,0.2)]",
  executive: "bg-violet-600 text-white shadow-[0_0_15px_rgba(124,58,237,0.2)]",
  hr: "bg-pink-600 text-white shadow-[0_0_15px_rgba(219,39,119,0.2)]",
  salesperson: "bg-amber-600 text-white shadow-[0_0_15px_rgba(217,119,6,0.2)]",
  technician: "bg-blue-600 text-white shadow-[0_0_15px_rgba(37,99,235,0.2)]",
  [SUSPENDED_ROLE]: "bg-red-600 text-white shadow-[0_0_15px_rgba(220,38,38,0.2)]",
};

export function roleLabel(role?: string | null): string {
  if (!role) return ROLE_LABELS[CUSTOMER_ROLE];
  return ROLE_LABELS[role] ?? role.charAt(0).toUpperCase() + role.slice(1);
}

export function isStaffRole(role?: string | null): role is StaffRole {
  return !!role && (STAFF_ROLES as readonly string[]).includes(role);
}

/**
 * Roles that may open the staff console at /admin. Technicians work in the tech
 * hub instead, and customers stay on their own dashboard.
 */
export const CONSOLE_ROLES: StaffRole[] = [
  "admin",
  "manager",
  "executive",
  "hr",
  "salesperson",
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
 * Console sections each role may open. `null` means the whole console.
 *
 * This filters the sidebar, and every section layout calls
 * requireConsoleSection with the same answer, so the filter is enforced on the
 * server too: a typed /admin/site URL is refused, not just hidden.
 */
export const CONSOLE_SECTIONS: Record<StaffRole, string[] | null> = {
  admin: null,
  manager: null,
  executive: null,
  hr: ["/admin/staff", "/admin/audits", "/admin/messages", "/admin/erp"],
  salesperson: [
    "/admin/products",
    "/admin/customers",
    "/admin/appointments",
    // A salesperson runs the counter, so the job console is the place they
    // take an in-store card + cash split payment.
    "/admin/job-console",
    "/admin/promos",
    "/admin/messages",
    "/admin/erp",
  ],
  technician: [],
};

export function canOpenConsoleSection(role: string | null | undefined, href: string): boolean {
  if (!isConsoleRole(role)) return false;
  // The console dashboard is the landing page for every console role.
  if (href === "/admin") return true;
  const allowed = CONSOLE_SECTIONS[role];
  return (
    allowed === null ||
    allowed.some((section) => href === section || href.startsWith(`${section}/`))
  );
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
