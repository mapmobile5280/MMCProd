import { requireConsoleSection } from "@/lib/console-guard";

export const dynamic = "force-dynamic";

export default async function AdminPaymentsLayout({ children }: { children: React.ReactNode }) {
  await requireConsoleSection("/admin/payments");
  return children;
}
