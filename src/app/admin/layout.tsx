import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/supabase-server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import AdminShell from "./AdminShell";

/**
 * Server-side gate for the admin area: no session means no admin HTML at all,
 * and a non-admin session is bounced before anything renders. Rendering per
 * request keeps the decision fresh and stops a cached shell being handed out.
 */
export const dynamic = "force-dynamic";

/** Roles change rarely; a short cache keeps a DB round-trip off every render. */
const ROLE_TTL_MS = 60_000;
const roleCache = new Map<string, { role: string; expires: number }>();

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

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getServerUser();
  if (!user) redirect("/login?redirect=/admin");

  // Managers run the shop floor (jobs, refunds, promo codes); only they and
  // admins see the operator area.
  const role = await roleFor(user.id);
  if (role !== "admin" && role !== "manager") redirect("/dashboard");

  return <AdminShell>{children}</AdminShell>;
}
