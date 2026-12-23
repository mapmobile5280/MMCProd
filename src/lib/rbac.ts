/**
 * Role-based access control catalogue.
 *
 * The database tables `app_roles`, `permissions` and `role_permissions` are
 * the source of truth at runtime. This module holds the shared permission
 * names, the console-section map, and the default seed matrix used by the
 * migration and by the in-memory test database.
 */

export const ACCESS_LEVELS = [1, 2, 3] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export const ACCESS_LEVEL_LABELS: Record<AccessLevel, string> = {
  1: "Level 1 · View and own tools",
  2: "Level 2 · Create and operate",
  3: "Level 3 · Manage, approve and administer",
};

export function normalizeAccessLevel(value: unknown): AccessLevel {
  const n = Number(value);
  if (n === 1 || n === 2 || n === 3) return n;
  // Older staff accounts predate access levels. The migration promotes them
  // to level 3, so a missing value keeps that legacy access.
  return 3;
}

export const PERMISSIONS = [
  "dashboard.view",
  "appointments.view",
  "appointments.manage",
  "appointments.notify",
  "appointments.charge_fee",
  "products.view",
  "products.manage",
  "installations.view",
  "installations.manage",
  "install_views.view",
  "install_views.manage",
  "staff.view",
  "staff.create",
  "staff.manage",
  "staff.erp_credentials",
  "audits.view",
  "customers.view",
  "customers.manage",
  "job_console.view",
  "job_console.manage",
  "job_console.refund",
  "job_console.credit",
  "promos.view",
  "promos.manage",
  "messages.view",
  "messages.send",
  "site.view",
  "site.manage",
  "live_orders.view",
  "live_orders.manage",
  "diagnostics.view",
  "erp.access",
  "tech.access",
  "tech.jobs.update",
  "tech.payments.charge",
  "tech.location",
  "jobs.manage",
  "jobs.override",
  "jobs.force_complete",
  "bookings.communicate",
  "bookings.track",
  "system.admin",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  "dashboard.view": "View console dashboard",
  "appointments.view": "View appointments",
  "appointments.manage": "Edit, reschedule and cancel appointments",
  "appointments.notify": "Send appointment updates",
  "appointments.charge_fee": "Charge late-change or restocking fees",
  "products.view": "View products",
  "products.manage": "Create, edit and delete products",
  "installations.view": "View installations",
  "installations.manage": "Edit installations",
  "install_views.view": "View install photos",
  "install_views.manage": "Add and edit install photos and notes",
  "staff.view": "View staff",
  "staff.create": "Create staff accounts",
  "staff.manage": "Change staff role, access level and archive",
  "staff.erp_credentials": "Manage ERP terminal credentials",
  "audits.view": "View audit trail",
  "customers.view": "View customers",
  "customers.manage": "Edit customers",
  "job_console.view": "Open job console",
  "job_console.manage": "Record payments, assign jobs and update sales",
  "job_console.refund": "Issue refunds",
  "job_console.credit": "Issue store credit and gift cards",
  "promos.view": "View promo codes",
  "promos.manage": "Create and edit promo codes",
  "messages.view": "View customer messages",
  "messages.send": "Send customer messages",
  "site.view": "View site settings",
  "site.manage": "Edit site settings and catalog",
  "live_orders.view": "View live orders",
  "live_orders.manage": "Manage live orders",
  "diagnostics.view": "View system diagnostics",
  "erp.access": "Open Retail ERP",
  "tech.access": "Open the installer tech hub",
  "tech.jobs.update": "Accept, start, arrive and complete assigned jobs",
  "tech.payments.charge": "Charge an additional amount on a job",
  "tech.location": "Share installer location for active jobs",
  "jobs.manage": "Assign and dispatch jobs",
  "jobs.override": "Override job state",
  "jobs.force_complete": "Force-complete a job",
  "bookings.communicate": "Call, message and radio customers",
  "bookings.track": "Share and view live tracking",
  "system.admin": "System administration",
};

type RoleMatrix = Record<string, Record<string, number>>;

const TECHNICIAN: RoleMatrix[string] = {
  "tech.access": 1,
  "tech.jobs.update": 1,
  "tech.location": 1,
  "tech.payments.charge": 2,
  "bookings.communicate": 1,
  "bookings.track": 1,
};

const SALESPERSON: RoleMatrix[string] = {
  "dashboard.view": 1,
  "appointments.view": 1,
  "appointments.manage": 2,
  "appointments.notify": 2,
  "products.view": 1,
  "customers.view": 1,
  "customers.manage": 2,
  "job_console.view": 1,
  "job_console.manage": 1,
  "job_console.refund": 3,
  "job_console.credit": 3,
  "promos.view": 1,
  "promos.manage": 2,
  "messages.view": 1,
  "messages.send": 2,
  "erp.access": 1,
  "bookings.communicate": 1,
  "bookings.track": 1,
};

const MANAGER: RoleMatrix[string] = {
  ...SALESPERSON,
  "appointments.charge_fee": 3,
  "products.manage": 2,
  "installations.view": 1,
  "installations.manage": 2,
  "install_views.view": 1,
  "install_views.manage": 2,
  "staff.view": 1,
  "staff.create": 3,
  "staff.manage": 3,
  "audits.view": 1,
  "live_orders.view": 1,
  "live_orders.manage": 2,
  "site.view": 1,
  "site.manage": 2,
  "tech.access": 1,
  "tech.jobs.update": 1,
  "tech.payments.charge": 2,
  "jobs.manage": 2,
  "jobs.force_complete": 3,
};

const SUPERVISOR: RoleMatrix[string] = {
  ...MANAGER,
  "jobs.override": 2,
  "live_orders.manage": 2,
};

const OPERATIONS: RoleMatrix[string] = Object.fromEntries(
  PERMISSIONS.filter((permission) => permission !== "system.admin").map((permission) => [
    permission,
    /\.view$/.test(permission) ||
    ["tech.access", "tech.location", "bookings.communicate", "bookings.track", "erp.access"].includes(permission)
      ? 1
      : [
            "staff.create",
            "staff.manage",
            "staff.erp_credentials",
            "job_console.refund",
            "job_console.credit",
            "appointments.charge_fee",
            "jobs.force_complete",
            "diagnostics.view",
          ].includes(permission)
        ? 3
        : 2,
  ])
);

const FULL: RoleMatrix[string] = Object.fromEntries(
  PERMISSIONS.map((permission) => [permission, 1])
);

// Staff account with admin operation privileges. Website administration
// (site settings and system administration) stays with the Admin account.
const ADMIN_OPERATIONS: RoleMatrix[string] = Object.fromEntries(
  PERMISSIONS.filter(
    (permission) => !["system.admin", "site.view", "site.manage"].includes(permission)
  ).map((permission) => [permission, 1])
);

export const DEFAULT_ROLE_PERMISSIONS: RoleMatrix = {
  customer: {},
  suspended: {},
  technician: TECHNICIAN,
  salesperson: SALESPERSON,
  manager: MANAGER,
  supervisor: SUPERVISOR,
  operations: OPERATIONS,
  admin_operations: ADMIN_OPERATIONS,
  admin: FULL,
  developer: FULL,
};

export const FULL_ACCESS_ROLES = ["admin", "developer"] as const;

export function isFullAccessRole(role?: string | null): boolean {
  return !!role && (FULL_ACCESS_ROLES as readonly string[]).includes(role);
}

export interface StaffAccess {
  userId: string;
  role: string;
  accessLevel: AccessLevel;
  permissions: string[];
}

export function permissionsFor(role: string, accessLevel: AccessLevel): string[] {
  if (isFullAccessRole(role)) return [...PERMISSIONS];
  const matrix = DEFAULT_ROLE_PERMISSIONS[role] ?? {};
  return Object.entries(matrix)
    .filter(([, minLevel]) => minLevel <= accessLevel)
    .map(([permission]) => permission);
}

export function hasPermission(permissions: readonly string[], permission: string): boolean {
  return permissions.includes(permission);
}

export function hasAllPermissions(permissions: readonly string[], required: readonly string[]): boolean {
  return required.every((permission) => permissions.includes(permission));
}

/** Default seed rows for the `role_permissions` table. */
export function defaultRolePermissionRows(): Array<{
  role: string;
  permission_key: string;
  min_level: number;
}> {
  return Object.entries(DEFAULT_ROLE_PERMISSIONS).flatMap(([role, grants]) =>
    Object.entries(grants).map(([permission_key, min_level]) => ({
      role,
      permission_key,
      min_level,
    }))
  );
}

/** Map a console URL prefix to the permission that opens it. */
export const CONSOLE_SECTION_PERMISSIONS: Record<string, Permission> = {
  "/admin": "dashboard.view",
  "/admin/appointments": "appointments.view",
  "/admin/products": "products.view",
  "/admin/installations": "installations.view",
  "/admin/install-views": "install_views.view",
  "/admin/staff": "staff.view",
  "/admin/audits": "audits.view",
  "/admin/customers": "customers.view",
  "/admin/job-console": "job_console.view",
  "/admin/payments": "job_console.view",
  "/admin/promos": "promos.view",
  "/admin/messages": "messages.view",
  "/admin/site": "site.view",
  "/admin/live-orders": "live_orders.view",
  "/admin/erp": "erp.access",
};

export function consolePermissionForSection(href: string): Permission | undefined {
  if (CONSOLE_SECTION_PERMISSIONS[href]) return CONSOLE_SECTION_PERMISSIONS[href];
  return Object.entries(CONSOLE_SECTION_PERMISSIONS)
    .filter(([section]) => href === section || href.startsWith(`${section}/`))
    .sort((a, b) => b[0].length - a[0].length)[0]?.[1];
}

export function canOpenConsoleSection(
  permissions: readonly string[],
  href: string
): boolean {
  const permission = consolePermissionForSection(href);
  if (!permission) return false;
  // The dashboard is the landing page for every console user with a role.
  if (permission === "dashboard.view") return true;
  return hasPermission(permissions, permission);
}
