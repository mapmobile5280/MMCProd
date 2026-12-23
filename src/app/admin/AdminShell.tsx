"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Calendar,
  Wrench,
  Users,
  Settings,
  ChevronRight,
  MessageSquare,
  Package,
  User,
  ShieldCheck,
  Images,
  History as HistoryIcon,
  ClipboardList,
  TicketPercent,
  Menu,
  X,
  Globe,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import ErrorBoundary from "@/components/error-boundary";
import { roleLabel, type StaffRole } from "@/lib/roles";
import { ACCESS_LEVEL_LABELS, canOpenConsoleSection, type AccessLevel } from "@/lib/rbac";

const navigation = [
    { name: 'Dashboard', href: '/admin', icon: LayoutDashboard },
    { name: 'Appointments', href: '/admin/appointments', icon: Calendar },
    { name: 'Products', href: '/admin/products', icon: Package },
    { name: 'Installations', href: '/admin/installations', icon: Wrench },
    { name: 'Install Views', href: '/admin/install-views', icon: Images },
    { name: 'Staff', href: '/admin/staff', icon: ShieldCheck },
    { name: 'Audits', href: '/admin/audits', icon: HistoryIcon },
    { name: 'Customers', href: '/admin/customers', icon: Users },
    { name: 'Job Console', href: '/admin/job-console', icon: ClipboardList },
    { name: 'Payments', href: '/admin/payments', icon: Wallet },
    { name: 'Promo Codes', href: '/admin/promos', icon: TicketPercent },
    { name: 'Messages', href: '/admin/messages', icon: MessageSquare },
    { name: 'Site', href: '/admin/site', icon: Globe },
  ];

/**
 * The admin chrome. Authorisation happens on the server in layout.tsx, so this
 * only has to draw the sidebar and the page — there is no client-side gate left
 * to hang on a spinner.
 *
 * Below lg the sidebar becomes a drawer so the console is usable on a phone or
 * a tablet held upright; from lg up it stays permanently visible.
 */
export default function AdminShell({
  children,
  role,
  accessLevel,
  permissions,
  erpModules,
}: {
  children: React.ReactNode;
  role: StaffRole;
  accessLevel: AccessLevel;
  permissions: string[];
  erpModules: { id: string; title: string }[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const deniedSection = useSearchParams().get("denied");
  const [open, setOpen] = useState(false);

  // Each user sees the sections their RBAC permissions open; the server gate
  // in layout.tsx and each section layout enforce the same map.
  const visibleNavigation = navigation.filter((item) =>
    canOpenConsoleSection(permissions, item.href)
  );

  // /admin matches every console page as a prefix, so the longest match wins:
  // otherwise every page would call itself "Dashboard" and highlight it.
  const activeItem = visibleNavigation
    .filter((item) => pathname === item.href || pathname.startsWith(item.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0];

  // ERP modules are ordinary console pages: they sit in this sidebar instead of
  // behind a separate Retail ERP tab, so moving between store operations and
  // installations/products is one click either way.
  const erpItems = erpModules.map((module) => ({
    name: module.title,
    href: `/admin/erp/${module.id}`,
    id: module.id,
  }));
  const activeErp = erpItems
    .filter((item) => pathname === item.href || pathname.startsWith(item.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0];

  // Navigating to another console page closes the drawer behind it.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  return (
      <div className="dark dark-surface flex min-h-screen bg-[#050505]">
      {/* Drawer backdrop, only while the sidebar is over the page */}
      {open && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-white/10 bg-[#0a0a0a] transition-transform duration-200 ease-out lg:w-64 lg:max-w-none lg:translate-x-0 2xl:w-72",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-start justify-between gap-3 p-5 sm:p-6 lg:p-8 2xl:p-10">
          <div>
            <Link href="/" className="inline-flex items-center gap-2 text-xl font-black tracking-tighter">
              <span className="text-white">MAP</span>
              <span className="text-primary">mobile</span>
            </Link>
            <div className="mt-1 text-[10px] font-bold text-foreground/40 uppercase tracking-[0.2em]">
              {roleLabel(role)} Console
            </div>
            <div className="mt-1 text-[9px] font-bold text-foreground/30 uppercase tracking-[0.15em]">
              {ACCESS_LEVEL_LABELS[accessLevel]}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setOpen(false)}
            className="shrink-0 text-foreground/60 hover:text-white lg:hidden"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <nav className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4 space-y-1">
          {erpItems.length > 0 ? (
            <div className="pb-4">
              <p className="px-4 pb-2 text-[9px] font-black uppercase tracking-[0.25em] text-foreground/30">
                Store Operations
              </p>
              <div className="space-y-0.5">
                {erpItems.map((item) => {
                  const isActive = item.id === activeErp?.id;
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      className={cn(
                        "flex items-center gap-2 rounded-lg px-4 py-2 text-[12px] font-bold transition-all",
                        isActive
                          ? "bg-primary/15 text-primary"
                          : "text-foreground/55 hover:bg-white/5 hover:text-white"
                      )}
                    >
                      <span className="w-6 shrink-0 text-[10px] font-black tabular-nums text-foreground/35">
                        {item.id}
                      </span>
                      <span className="truncate">{item.name}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ) : null}

          {visibleNavigation.map((item) => {
            // On an ERP page the module below is the active one, so Dashboard
            // must not stay lit just because /admin is a prefix of the route.
            const isActive = !activeErp && item.href === activeItem?.href;
            return (
              <Link
                key={item.name}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all group",
                  isActive 
                    ? "bg-primary text-white shadow-[0_0_20px_rgba(0,102,255,0.2)]" 
                    : "text-foreground/60 hover:text-white hover:bg-white/5"
                )}
              >
                <item.icon className={cn("h-5 w-5 shrink-0", isActive ? "text-white" : "text-foreground/40 group-hover:text-primary")} />
                {item.name}
                {isActive && <ChevronRight className="ml-auto h-4 w-4 shrink-0" />}
              </Link>
            );
          })}

        </nav>

        <div className="p-4 mt-auto border-t border-white/5">
          <Link
            href="/"
            className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold text-foreground/60 hover:text-white hover:bg-white/5 transition-all"
          >
            <Settings className="h-5 w-5 shrink-0 text-foreground/40" />
            Back to Site
          </Link>
        </div>
      </aside>

      {/* Main Content */}
      <main className="min-w-0 flex-1 min-h-screen lg:ml-64 2xl:ml-72">
          <header className="h-16 border-b border-white/10 flex items-center justify-between gap-3 px-4 sm:px-6 lg:h-20 lg:px-8 2xl:px-10 bg-[#0a0a0a]/50 backdrop-blur-md sticky top-0 z-40">
            <div className="flex min-w-0 items-center gap-3 sm:gap-6 lg:gap-8">
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setOpen(true)}
                className="shrink-0 text-foreground/60 hover:text-white lg:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" />
              </Button>
              <h1 className="truncate text-xs font-bold uppercase tracking-widest text-foreground/60 sm:text-sm">
                {activeErp?.name || activeItem?.name || 'Admin'}
              </h1>

              <div className="hidden md:flex bg-white/5 border border-white/10 p-1 rounded-xl items-center gap-1">
                <Button 
                  onClick={() => router.push("/")}
                  variant="ghost" 
                  className="rounded-lg px-3 py-1.5 h-auto text-[9px] font-black uppercase tracking-widest text-foreground/40 hover:text-white hover:bg-white/5 lg:px-4"
                >
                  <Globe className="h-3 w-3 mr-2" />
                  Site View
                </Button>
                <Button 
                  variant="ghost" 
                  className="rounded-lg px-3 py-1.5 h-auto text-[9px] font-black uppercase tracking-widest bg-primary text-white shadow-lg shadow-primary/20 hover:bg-primary lg:px-4"
                >
                  <ShieldCheck className="h-3 w-3 mr-2" />
                  Admin Console
                </Button>
              </div>
            </div>
            
            <div className="flex shrink-0 items-center gap-4">
            <div className="h-8 w-8 rounded-full bg-primary/20 border border-primary/20 flex items-center justify-center">
              <span className="text-xs font-bold text-primary">AD</span>
            </div>
          </div>
        </header>

          <div className="p-4 sm:p-6 lg:p-8 2xl:p-10 4xl:p-12">
            {deniedSection ? (
              <div
                role="alert"
                className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-bold text-red-300"
              >
                Your role cannot open {deniedSection}. Ask an administrator if you need access.
              </div>
            ) : null}
            <ErrorBoundary>
              {children}
            </ErrorBoundary>
          </div>

      </main>
    </div>
  );
}
