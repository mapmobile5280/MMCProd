"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CreditCard, Heart, LayoutDashboard, Package, Settings } from "lucide-react";
import { cn } from "@/lib/utils";

const tabs = [
  { label: "Overview", href: "/dashboard", icon: LayoutDashboard, exact: true },
  { label: "Jobs", href: "/dashboard/jobs", icon: Package, exact: false },
  { label: "Favorites", href: "/dashboard/favorites", icon: Heart, exact: true },
  { label: "Payment methods", href: "/dashboard/payment-methods", icon: CreditCard, exact: true },
  { label: "Profile", href: "/dashboard/profile", icon: Settings, exact: true },
];

export function DashboardNav() {
  const pathname = usePathname() || "/dashboard";

  return (
    <nav className="flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((tab) => {
        const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-xl border px-4 py-2.5 text-[10px] font-black uppercase tracking-widest transition-colors",
              active
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-white/10 bg-white/[0.03] text-foreground/50 hover:border-white/20 hover:text-foreground"
            )}
          >
            <tab.icon className="h-3.5 w-3.5" />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
