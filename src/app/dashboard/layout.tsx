import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/supabase-server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isStaffRole, roleHome } from "@/lib/roles";

/**
 * Server-side gate for the customer dashboard. The page itself still routes
 * admins and technicians to their own areas; this only guarantees that no
 * signed-in-only shell is ever sent to an anonymous visitor.
 */
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getServerUser();
  if (!user) redirect("/login?redirect=/dashboard");

  // The user console is for customers. Staff who reach /dashboard are sent to
  // the console their role works in, even though the page itself also checks.
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();

  if (isStaffRole(profile?.role)) redirect(roleHome(profile?.role));

  return <>{children}</>;
}
