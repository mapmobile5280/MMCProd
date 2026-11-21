import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/supabase-server";

/**
 * Server-side gate for the customer dashboard. The page itself still routes
 * admins and technicians to their own areas; this only guarantees that no
 * signed-in-only shell is ever sent to an anonymous visitor.
 */
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getServerUser();
  if (!user) redirect("/login?redirect=/dashboard");

  return <>{children}</>;
}
