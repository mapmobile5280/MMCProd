import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/supabase-server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import AdminShell from "./AdminShell";
import { developerAllowedHere, isConsoleRole, roleHome } from "@/lib/roles";
import { canOpenConsoleSection } from "@/lib/rbac";
import { ERP_TREE } from "@/lib/erp/menu";
import { canOpenErpSection, defaultErpRole, isErpRole, type ErpRole } from "@/lib/erp/rbac";
import { loadStaffAccess } from "@/lib/rbac-server";

/**
 * Server-side gate for the admin area: no session means no admin HTML at all,
 * and a customer or removed staff account is bounced before anything renders.
 * Access is read fresh on every request so role and access-level changes apply
 * immediately.
 */
export const dynamic = "force-dynamic";

/**
 * The ERP role comes from the credential row when one exists, otherwise from
 * the staff role. The sidebar uses it to list only the modules this user may
 * actually open; the screens re-check on every request.
 */
async function erpRoleFor(userId: string, profileRole: string): Promise<ErpRole | null> {
  const { data } = await supabaseAdmin
    .from("erp_user_credentials")
    .select("erp_role, erp_active")
    .eq("user_id", userId)
    .maybeSingle();

  return data?.erp_active !== false && isErpRole(data?.erp_role)
    ? data.erp_role
    : defaultErpRole(profileRole);
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getServerUser();
  if (!user) redirect("/login?redirect=/admin");

  const { access } = await loadStaffAccess(user.id);
  if (!access || !isConsoleRole(access.role)) {
    redirect(roleHome(access?.role));
  }
  // The developer account is for local development only.
  if (access.role === "developer" && !developerAllowedHere()) {
    redirect("/login?error=developer-prod");
  }

  // Store operations are console sections, not a separate app: the modules are
  // handed to the shell so they can sit in the same sidebar as Installations
  // and Products, filtered by the ERP role.
  const erpRole = canOpenConsoleSection(access.permissions, "/admin/erp")
    ? await erpRoleFor(user.id, access.role)
    : null;
  const erpModules = erpRole
    ? ERP_TREE.flatMap((node) =>
        node.kind === "menu" && canOpenErpSection(erpRole, node.id)
          ? [{ id: node.id, title: node.title }]
          : []
      )
    : [];

  return (
    <AdminShell
      role={access.role}
      accessLevel={access.accessLevel}
      permissions={access.permissions}
      erpModules={erpModules}
    >
      {children}
    </AdminShell>
  );
}
