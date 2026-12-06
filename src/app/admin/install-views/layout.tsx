import { requireConsoleSection } from "@/lib/console-guard";

/**
 * Section gate: the console layout admits the role, this layout admits the
 * section. A direct URL to a section the role does not work in is redirected
 * before any page code runs.
 */
export const dynamic = "force-dynamic";

export default async function AdminSectionLayout({ children }: { children: React.ReactNode }) {
  await requireConsoleSection("/admin/install-views");
  return children;
}
