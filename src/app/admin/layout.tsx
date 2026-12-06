import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/supabase-server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import AdminShell from "./AdminShell";
import { canOpenConsoleSection, isConsoleRole, roleHome } from "@/lib/roles";
import { ERP_TREE } from "@/lib/erp/menu";
import { canOpenErpSection, defaultErpRole, isErpRole, type ErpRole } from "@/lib/erp/rbac";

/**
 * Server-side gate for the admin area: no session means no admin HTML at all,
 * and a non-admin session is bounced before anything renders. Rendering per
 * request keeps the decision fresh and stops a cached shell being handed out.
 */
export const dynamic = "force-dynamic";

/** Roles change rarely; a short cache keeps a DB round-trip off every render. */
const ROLE_TTL_MS = 60_000;
const roleCache = new Map<string, { role: string; expires: number }>();
const erpRoleCache = new Map<string, { role: ErpRole; expires: number }>();

async function roleFor(userId: string): Promise<string> {
  const cached = roleCache.get(userId);
  if (cached && cached.expires > Date.now()) return cached.role;

  const { data } = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  const role = data?.role ?? "";
  roleCache.set(userId, { role, expires: Date.now() + ROLE_TTL_MS });
  if (roleCache.size > 500) roleCache.clear();
  return role;
}

/**
 * The ERP role comes from the credential row when one exists, otherwise from
 * the console role. The sidebar uses it to list only the modules this user may
 * actually open; the screens re-check on every request.
 */
async function erpRoleFor(userId: string, profileRole: string): Promise<ErpRole | null> {
  const cached = erpRoleCache.get(userId);
  if (cached && cached.expires > Date.now()) return cached.role;

  const { data } = await supabaseAdmin
    .from("erp_user_credentials")
    .select("erp_role, erp_active")
    .eq("user_id", userId)
    .maybeSingle();

  const role =
    data?.erp_active !== false && isErpRole(data?.erp_role)
      ? data.erp_role
      : defaultErpRole(profileRole);

  if (role) {
    erpRoleCache.set(userId, { role, expires: Date.now() + ROLE_TTL_MS });
    if (erpRoleCache.size > 500) erpRoleCache.clear();
  }
  return role;
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getServerUser();
  if (!user) redirect("/login?redirect=/admin");

  // The console belongs to the office roles (admin, manager, executive, HR,
  // sales). Technicians work in the tech hub and customers on their dashboard,
  // so both are sent to the place their role actually lives.
  const role = await roleFor(user.id);
  if (!isConsoleRole(role)) redirect(roleHome(role));

  // Store operations are console sections, not a separate app: the modules are
  // handed to the shell so they can sit in the same sidebar as Installations
  // and Products, filtered by the ERP role.
  const erpRole = canOpenConsoleSection(role, "/admin/erp") ? await erpRoleFor(user.id, role) : null;
  const erpModules = erpRole
    ? ERP_TREE.flatMap((node) =>
        node.kind === "menu" && canOpenErpSection(erpRole, node.id)
          ? [{ id: node.id, title: node.title }]
          : []
      )
    : [];

  return (
    <AdminShell role={role} erpModules={erpModules}>
      {children}
    </AdminShell>
  );
}
