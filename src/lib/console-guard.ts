import { redirect } from "next/navigation";
import { getServerUser } from "./supabase-server";
import { supabaseAdmin } from "./supabase-admin";
import { canOpenConsoleSection, isConsoleRole, roleHome, type StaffRole } from "./roles";

/**
 * Per-section server gate for the console.
 *
 * The layout in app/admin decides whether a role may open the console at all;
 * this decides whether it may open *this* section. It runs in each section's
 * layout, so /admin/site is refused before any of the page renders even when
 * the URL is typed directly.
 *
 * The role read is intentionally uncached: a demotion has to take effect on the
 * next request, not whenever a cached copy expires.
 */
export async function requireConsoleSection(section: string): Promise<{ userId: string; role: StaffRole }> {
  const user = await getServerUser();
  if (!user) {
    redirect(`/login?redirect=${encodeURIComponent(section)}`);
  }

  const { data } = await supabaseAdmin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = data?.role ?? "";

  if (!isConsoleRole(role)) {
    redirect(roleHome(role));
  }

  if (!canOpenConsoleSection(role, section)) {
    redirect(`/admin?denied=${encodeURIComponent(section)}`);
  }

  return { userId: user.id, role };
}
