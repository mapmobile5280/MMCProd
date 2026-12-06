import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getServerUser } from "@/lib/supabase-server";
import { requireConsoleSection } from "@/lib/console-guard";
import { resolveErpIdentity } from "@/lib/erp/session";
import { buildScreen, helpText } from "@/lib/erp/screens";
import { ERP_TREE, erpNode, pathOf, sortedChildren } from "@/lib/erp/menu";
import { canOpenErpSection, ERP_ROLE_LABELS } from "@/lib/erp/rbac";
import { logErpAudit } from "@/lib/erp/actions";
import ErpWorkspace, { type ErpChildCard, type ErpModuleCard } from "@/components/erp/ErpWorkspace";

/**
 * Retail ERP. The console layout and this page both gate access; the ERP role
 * (from erp_user_credentials, or mapped from the console role) decides which
 * modules and screens render.
 */
export const dynamic = "force-dynamic";

function slugToId(slug?: string[]): string {
  const parts = (slug ?? []).filter(Boolean);
  return parts.length ? parts.join(".") : "MAIN";
}

function screenCount(nodeId: string): number {
  const node = erpNode(nodeId);
  if (!node) return 0;
  if (node.kind === "screen") return 1;
  return node.children.reduce((total, child) => total + screenCount(child.id), 0);
}

function startOfToday(): string {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return start.toISOString();
}

export default async function ErpPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug?: string[] }>;
  searchParams: Promise<{ q?: string }>;
}) {
  await requireConsoleSection("/admin/erp");

  const user = await getServerUser();
  if (!user) redirect("/login?redirect=/admin/erp");

  const identity = await resolveErpIdentity(user);
  if (!identity) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-8">
        <h2 className="text-2xl font-black uppercase italic tracking-tight">Retail ERP</h2>
        <p className="mt-2 max-w-xl text-sm font-medium text-foreground/60">
          Your role has no ERP role mapped. An administrator can assign one from Staff → ERP credentials.
        </p>
      </div>
    );
  }

  const { slug } = await params;
  const { q } = await searchParams;
  const id = slugToId(slug);

  const modules: ErpModuleCard[] = ERP_TREE.filter((module) => canOpenErpSection(identity.role, module.id)).map((module) => ({
    id: module.id,
    title: module.title,
    go: module.go,
    screens: screenCount(module.id),
  }));

  const breadcrumbFor = (screenId: string) =>
    pathOf(screenId)
      .filter((nodeId) => nodeId !== "MAIN" && erpNode(nodeId))
      .map((nodeId) => {
        const node = erpNode(nodeId)!;
        return { id: node.id, title: node.id === "MAIN" ? node.title : `${node.id} ${node.title}` };
      });

  if (id === "MAIN") {
    const today = startOfToday();
    const [sales, purchaseOrders, clockedIn, specialOrders] = await Promise.all([
      supabaseAdmin
        .from("erp_sales")
        .select("total, status, tender")
        .eq("store_code", identity.store)
        .gte("created_at", today),
      supabaseAdmin
        .from("erp_purchase_orders")
        .select("id", { count: "exact", head: true })
        .eq("store_code", identity.store)
        .neq("status", "CLOSED"),
      supabaseAdmin
        .from("erp_time_logs")
        .select("id", { count: "exact", head: true })
        .eq("store_code", identity.store)
        .is("clock_out", null)
        .gte("clock_in", today),
      supabaseAdmin
        .from("erp_special_orders")
        .select("id", { count: "exact", head: true })
        .eq("store_code", identity.store)
        .in("status", ["OPEN", "ORDERED", "RESERVED"]),
    ]);

    const missingTables = [sales, purchaseOrders, clockedIn, specialOrders].some((result) => result.error?.code === "42P01");
    const posted = (sales.data ?? []).filter((row) => row.status !== "VOID");
    const salesTotal = posted.reduce((sum, row) => sum + Number(row.total ?? 0), 0);

    return (
      <ErpWorkspace
        mode="dashboard"
        identity={identity}
        modules={modules}
        setupWarning={
          missingTables
            ? "The ERP tables are not installed on this database yet. Apply migrations/2026-12-06_erp.sql (or run the ERP seed) and reload."
            : null
        }
        stats={[
          {
            key: "sales",
            label: "Sales today",
            value: `$${salesTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
            note: `${posted.length} invoice${posted.length === 1 ? "" : "s"} posted`,
          },
          {
            key: "orders",
            label: "Open purchase orders",
            value: String(purchaseOrders.count ?? 0),
            note: "Awaiting receiving",
          },
          {
            key: "clock",
            label: "Clocked in",
            value: String(clockedIn.count ?? 0),
            note: `${identity.store} store`,
          },
          {
            key: "pos",
            label: "Open special orders",
            value: String(specialOrders.count ?? 0),
            note: "Reserves and backorders",
          },
        ]}
      />
    );
  }

  const node = erpNode(id);
  if (!node) {
    return (
      <ErpWorkspace
        mode="denied"
        identity={identity}
        modules={modules}
        breadcrumb={[{ id, title: id }]}
        view={{
          id,
          title: "Screen not found",
          mode: "VIEW",
          instructions: "Screen not found.",
          message: { text: `No screen ${id} exists in the ERP tree.`, tone: "error" },
        }}
      />
    );
  }

  const allowed = canOpenErpSection(identity.role, node.id);
  if (!allowed) {
    await logErpAudit({
      session: { sub: identity.userId, emp: identity.employeeNumber, role: identity.role, store: identity.store },
      action: "BLOCKED_SCREEN",
      screen: node.id,
      detail: node.title,
    });
    return (
      <ErpWorkspace
        mode="denied"
        identity={identity}
        modules={modules}
        breadcrumb={breadcrumbFor(node.id)}
        view={{
          id: node.id,
          title: node.title,
          mode: "VIEW",
          instructions: "Access denied.",
          message: { text: "CPF9802 - Not authorized to this screen. Insufficient security level.", tone: "error" },
        }}
      />
    );
  }

  if (node.kind === "menu") {
    const children: ErpChildCard[] = sortedChildren(node)
      .filter((child) => canOpenErpSection(identity.role, child.id))
      .map((child) => ({
        id: child.id,
        title: child.title,
        note: child.kind === "screen" ? child.note : `${child.children.length} screens`,
        kind: child.kind,
        go: child.go,
      }));

    return (
      <ErpWorkspace
        mode="menu"
        identity={identity}
        modules={modules}
        breadcrumb={breadcrumbFor(node.id)}
        items={children}
        view={{
          id: node.id,
          title: node.title,
          mode: "VIEW",
          instructions: "Choose a screen.",
          options: children.map((child) => ({ id: child.id, title: child.title, go: child.go })),
        }}
      />
    );
  }

  const { view, denied } = await buildScreen({
    id: node.id,
    session: {
      sub: identity.userId,
      emp: identity.employeeNumber,
      role: identity.role,
      store: identity.store,
    },
    q: q ?? "",
    message: q ? { text: `Filtered by "${q}".`, tone: "info" } : undefined,
  });

  if (denied) {
    await logErpAudit({
      session: { sub: identity.userId, emp: identity.employeeNumber, role: identity.role, store: identity.store },
      action: "BLOCKED_SCREEN",
      screen: node.id,
      detail: helpText(node, identity.role).join(" | ").slice(0, 120),
    });
  }

  return (
    <ErpWorkspace
      mode={denied ? "denied" : "screen"}
      identity={{ ...identity, roleLabel: ERP_ROLE_LABELS[identity.role] }}
      modules={modules}
      breadcrumb={breadcrumbFor(node.id)}
      view={view}
    />
  );
}
