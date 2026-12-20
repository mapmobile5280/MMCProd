/**
 * ERP (retail/POS) roles and the section allow-list behind the IBM i menu.
 *
 * The ERP roles are intentionally *not* a second copy of profiles.role: the
 * existing Admin Tools roles stay the source of truth, and each credential row
 * records which ERP role that user works as (`erp_user_credentials.erp_role`).
 * Two users can therefore both be `manager` on the website and work as MANAGER
 * and BOOKKEEPER in the terminal.
 *
 * Grants are dot-path patterns. `*` matches a whole subtree, an exact id matches
 * one screen, and a menu is open whenever any granted screen lives under it.
 */

export const ERP_ROLES = [
  "SALESPERSON",
  "INSTALLER",
  "INVENTORY_CLERK",
  "BOOKKEEPER",
  "MANAGER",
  "ADMIN",
] as const;

export type ErpRole = (typeof ERP_ROLES)[number];

export const ERP_ROLE_LABELS: Record<ErpRole, string> = {
  SALESPERSON: "Salesperson",
  INSTALLER: "Installer",
  INVENTORY_CLERK: "Inventory Clerk",
  BOOKKEEPER: "Bookkeeper",
  MANAGER: "Manager",
  ADMIN: "Administrator",
};

/** Default ERP role for each existing Admin Tools role. */
export const ERP_ROLE_FROM_PROFILE: Record<string, ErpRole> = {
  admin: "ADMIN",
  developer: "ADMIN",
  operations: "ADMIN",
  supervisor: "MANAGER",
  manager: "MANAGER",
  salesperson: "SALESPERSON",
  technician: "INSTALLER",
};

export function defaultErpRole(profileRole?: string | null): ErpRole | null {
  if (!profileRole) return null;
  return ERP_ROLE_FROM_PROFILE[profileRole] ?? null;
}

export function isErpRole(value?: string | null): value is ErpRole {
  return !!value && (ERP_ROLES as readonly string[]).includes(value);
}

const SALESPERSON_GRANTS = [
  "1.*",
  "2.1",
  "2.2",
  "2.5",
  "2.6",
  "2.7",
  "2.8",
  "2.26.2",
  "2.26.3",
  "2.26.4",
  "2.26.5",
  "3.1",
  "3.2",
  "3.3",
  "4.*",
  "6.1",
  "7.1",
  "7.2",
  "9.1",
  "9.2",
  "9.3",
  "13.1",
  "13.2",
  "13.3",
  "16.1",
  "16.2",
  "16.3",
];

const INSTALLER_GRANTS = [
  "3.1",
  "3.3",
  "4.3",
  "4.4",
  "4.5",
  "6.4",
  "6.5",
  "7.1",
  "7.2",
  "9.*",
  "16.2",
  "16.3",
  "16.4",
];

const INVENTORY_GRANTS = [
  "3.*",
  "4.4",
  "4.5",
  "4.6",
  "4.7",
  "5.5",
  "5.6",
  "5.7",
  "6.*",
  "7.1",
  "7.2",
  "12.*",
  "16.3",
  "16.4",
  "16.5",
  "16.6",
];

const BOOKKEEPER_GRANTS = [
  "2.1",
  "2.4",
  "5.1",
  "5.2",
  "5.3",
  "5.4",
  "5.8",
  "5.9",
  "5.10",
  "7.1",
  "7.2",
  "10.*",
  "11.*",
  "14.2",
  "14.3",
  "14.4",
  "14.5",
  "14.6",
  "17.*",
  "18.1",
  "18.2",
  "18.3",
  "18.4",
];

const MANAGER_GRANTS = [
  ...SALESPERSON_GRANTS,
  ...INSTALLER_GRANTS,
  ...INVENTORY_GRANTS,
  "1.11",
  "2.3",
  "2.4",
  "2.26.1",
  "2.26.32",
  "5.1",
  "5.2",
  "5.3",
  "5.4",
  "5.8",
  "5.9",
  "5.10",
  "7.3",
  "7.4",
  "7.5",
  "8.2",
  "10.1",
  "10.2",
  "10.3",
  "10.4",
  "14.1",
  "14.2",
  "14.3",
  "18.1",
  "18.2",
  "18.3",
  "18.4",
  "18.5",
];

/** What each ERP role may open. ADMIN is unrestricted. */
export const ERP_GRANTS: Record<ErpRole, string[]> = {
  ADMIN: ["*"],
  MANAGER: MANAGER_GRANTS,
  SALESPERSON: SALESPERSON_GRANTS,
  INSTALLER: INSTALLER_GRANTS,
  INVENTORY_CLERK: INVENTORY_GRANTS,
  BOOKKEEPER: BOOKKEEPER_GRANTS,
};

function patternAllows(pattern: string, id: string): boolean {
  if (pattern === "*") return true;
  if (pattern === id) return true;
  if (pattern.endsWith(".*")) {
    const stem = pattern.slice(0, -2);
    return id === stem || id.startsWith(`${stem}.`);
  }
  // A granted leaf also opens every menu that contains it.
  return id.length > 0 && pattern.startsWith(`${id}.`);
}

/**
 * May this role open this menu or screen? Menus with no permitted child
 * evaluate false, which is what filters the MAIN screen per role.
 */
export function canOpenErpSection(role: ErpRole | null | undefined, id: string): boolean {
  if (!role) return false;
  if (id === "MAIN") return true;
  const grants = ERP_GRANTS[role] ?? [];
  return grants.some((pattern) => patternAllows(pattern, id));
}

/**
 * Screens that show wholesale cost and margin. The matrix hides those columns
 * from SALESPERSON and INSTALLER even when they may see the screen itself.
 */
export function canSeeCost(role: ErpRole | null | undefined): boolean {
  return role === "ADMIN" || role === "MANAGER" || role === "BOOKKEEPER" || role === "INVENTORY_CLERK";
}

/** Writes that need a manager or admin, whatever the screen grants say. */
export const OVERRIDE_ROLES: ErpRole[] = ["MANAGER", "ADMIN"];

export function canOverride(role: ErpRole | null | undefined): boolean {
  return !!role && OVERRIDE_ROLES.includes(role);
}
