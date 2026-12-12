"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  Boxes,
  Car,
  ChevronRight,
  ClipboardList,
  Clock,
  CreditCard,
  Database,
  DollarSign,
  FileText,
  Landmark,
  Network,
  Package,
  Receipt,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShoppingCart,
  Table2,
  Tags,
  TicketPercent,
  Truck,
  Wallet,
  Wrench,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { staffFetch } from "@/lib/staff-fetch";
import { cn } from "@/lib/utils";
import type { ErpView } from "@/lib/erp/screens";
import { ERP_GO, ERP_NODES } from "@/lib/erp/menu";

/**
 * Retail ERP inside Admin Tools. Same cards, badges, tables and buttons as the
 * rest of the console — the WordStock screen tree is a navigation model, not a
 * terminal skin.
 */

const MODULE_ICONS: Record<string, typeof Package> = {
  "1": ShoppingCart,
  "2": BarChart3,
  "3": Package,
  "4": Search,
  "5": FileText,
  "6": Tags,
  "7": Clock,
  "8": Settings2,
  "9": Wrench,
  "10": Receipt,
  "11": CreditCard,
  "12": Truck,
  "13": TicketPercent,
  "14": Wallet,
  "15": Database,
  "16": ShieldAlert,
  "17": Landmark,
  "18": Car,
  "19": Network,
  "20": Table2,
};

const MODULE_BLURBS: Record<string, string> = {
  "1": "Counter invoices, returns, special orders, layaway and the drawer.",
  "2": "Daily sales, tender mix, rep productivity and commission projection.",
  "3": "Multi-store stock, receiving, transfers, counts, kits and serials.",
  "4": "Customers, vehicles, serials, vendor directory and fitment notes.",
  "5": "Cash sheets, margin, restocking, shrinkage, tax and labour reports.",
  "6": "Shelf tags, receiving labels, hold tags, bay hang-tags and markdowns.",
  "7": "Punch in and out, timecards, overrides and the clocked-in board.",
  "8": "Employees and PINs, pricing, stores, printers, roles and defaults.",
  "9": "Bay board, check-in, work orders, QC, utilisation and consumables.",
  "10": "Commercial accounts, AR aging, payments, credit holds and write-offs.",
  "11": "Vendor bills, three-way match, payment runs, credits and 1099s.",
  "12": "Purchase orders, receiving links, reorder suggestions and ETAs.",
  "13": "Promotions, bundles, spiffs, commission tiers and markdowns.",
  "14": "Schedules, labour budget, overtime, commission and payroll export.",
  "15": "Valuation, audit log, rollups, backups, period close and health.",
  "16": "Warranty intake, bench test, exchanges, quarantine and vendor RMAs.",
  "17": "Chart of accounts, journal batches, deposits and financial statements.",
  "18": "Dealership and fleet profiles, VIN intake, contract billing, dispatch.",
  "19": "Store sync, EDI logs, web intake, nightly batches and integrations.",
  "20": "Custom sorts, report layouts, saved reports and export queue.",
};

const STAT_ICONS: Record<string, typeof Package> = {
  sales: DollarSign,
  orders: ClipboardList,
  clock: Clock,
  pos: Truck,
};

export interface ErpModuleCard {
  id: string;
  title: string;
  go?: string;
  screens: number;
}

export interface ErpChildCard {
  id: string;
  title: string;
  note?: string;
  kind: "menu" | "screen";
  go?: string;
}

export interface ErpStat {
  key: string;
  label: string;
  value: string;
  note: string;
}

interface Props {
  mode: "dashboard" | "menu" | "screen" | "denied";
  identity: {
    name: string;
    employeeNumber: string;
    role: string;
    roleLabel: string;
    store: string;
    hasPin: boolean;
  };
  modules: ErpModuleCard[];
  view?: ErpView | null;
  items?: ErpChildCard[];
  breadcrumb?: { id: string; title: string }[];
  stats?: ErpStat[];
  setupWarning?: string | null;
}

const STORE_NAMES: Record<string, string> = {
  DEN: "STORE 01 - DENVER",
  LKW: "STORE 02 - LAKEWOOD",
  AUR: "STORE 03 - AURORA",
  WST: "STORE 04 - WESTMINSTER",
};

function ScreenHeader({
  identity,
  title,
  subtitle,
  actions,
}: {
  identity: Props["identity"];
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        <h2 className="text-3xl font-black uppercase italic tracking-tight">{title}</h2>
        <p className="mt-1 text-sm font-medium text-foreground/60">{subtitle}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="border-white/10 bg-white/5 text-[10px] font-black uppercase tracking-widest text-foreground/60">
          {STORE_NAMES[identity.store] ?? identity.store}
        </Badge>
        <Badge className="border-none bg-primary/15 text-[10px] font-black uppercase tracking-widest text-primary">
          {identity.roleLabel} · #{identity.employeeNumber}
        </Badge>
        {actions}
      </div>
    </div>
  );
}

function Breadcrumbs({ items }: { items: { id: string; title: string }[] }) {
  return (
    <nav className="flex flex-wrap items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-foreground/40">
      <Link href="/admin/erp" className="transition-colors hover:text-primary">
        Retail ERP
      </Link>
      {items.map((item) => (
        <span key={item.id} className="flex items-center gap-1.5">
          <ChevronRight className="h-3 w-3 text-foreground/20" />
          <Link href={`/admin/erp/${item.id.replace(/\./g, "/")}`} className="transition-colors hover:text-primary">
            {item.title}
          </Link>
        </span>
      ))}
    </nav>
  );
}

export default function ErpWorkspace({ mode, identity, modules, view, items, breadcrumb, stats, setupWarning }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [fields, setFields] = useState<Record<string, string>>(
    Object.fromEntries((view?.fields ?? []).map((field) => [field.name, field.value]))
  );
  const [message, setMessage] = useState(view?.message ?? null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [command, setCommand] = useState("");
  const commandRef = useRef<HTMLInputElement>(null);

  // The route is the same component, so moving to another screen has to reset
  // the form or it would carry the previous screen's values. The result banner
  // stays put across a refresh: the answer to "did my entry post?" must not
  // vanish with the invoice number inside it.
  const screenKey = useRef(`${pathname}|${view?.id ?? ""}`);
  useEffect(() => {
    const key = `${pathname}|${view?.id ?? ""}`;
    // A refresh of the same screen keeps what the operator typed; a move to
    // another screen starts from that screen's prompts.
    if (screenKey.current === key) return;
    screenKey.current = key;
    setFields(Object.fromEntries((view?.fields ?? []).map((field) => [field.name, field.value])));
    setSearch("");
    setMessage(view?.message ?? null);
  }, [view, pathname]);

  // "/" (or Ctrl/Cmd+K) jumps to the command line from anywhere on the page,
  // the way the option line worked in the terminal.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if ((event.key === "/" && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        commandRef.current?.focus();
        commandRef.current?.select();
      }
      if (event.key === "Escape" && document.activeElement === commandRef.current) {
        commandRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const runCommand = (event: React.FormEvent) => {
    event.preventDefault();
    const raw = command.trim().toUpperCase();
    if (!raw) return;
    if (raw === "MAIN") {
      setCommand("");
      router.push("/admin/erp");
      return;
    }
    const node = ERP_GO.get(raw) ?? ERP_NODES.get(raw);
    if (!node) {
      toast.error(`No menu or screen "${command.trim()}". Try 1, 2.26, 90 or POS.`);
      return;
    }
    setCommand("");
    router.push(`/admin/erp/${node.id.replace(/\./g, "/")}`);
  };

  const commandBar = (
    <form
      onSubmit={runCommand}
      className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.02] px-4 py-2.5 focus-within:border-primary/40"
    >
      <kbd className="hidden rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-black text-foreground/40 sm:block">
        /
      </kbd>
      <input
        ref={commandRef}
        value={command}
        onChange={(event) => setCommand(event.target.value)}
        placeholder="Type a menu number or GO name — 1, 2.26, 90, POS"
        aria-label="ERP command line"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-sm font-bold uppercase tracking-wide text-white placeholder:font-medium placeholder:normal-case placeholder:tracking-normal placeholder:text-foreground/30 focus:outline-none"
      />
      <span className="hidden text-[9px] font-black uppercase tracking-widest text-foreground/30 sm:block">
        Enter to open
      </span>
    </form>
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!view?.action || busy) return;
    setBusy(true);
    try {
      const response = await staffFetch("/api/erp/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: view.action, screen: view.id, fields }),
      });
      const body = await response.json();
      setMessage({ text: body.text ?? "Posted.", tone: body.tone ?? "info" });
      if (body.tone === "success") {
        toast.success(body.text);
        // Recall, add line and convert work on the same ticket, so the ticket
        // number stays in the form until the ticket is finished.
        const finished = ["CONVERT", "VOID"].includes((fields.action ?? "").toUpperCase());
        setFields((previous) => {
          const reset = Object.fromEntries((view.fields ?? []).map((field) => [field.name, field.value]));
          if (!finished && reset.hold_number !== undefined) reset.hold_number = previous.hold_number ?? "";
          return reset;
        });
        router.refresh();
      } else if (body.tone === "error") {
        toast.error(body.text);
      }
    } catch {
      setMessage({ text: "The entry could not be posted. Try again.", tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  if (mode === "dashboard") {
    return (
      <div className="space-y-8">
        {commandBar}
        <ScreenHeader
          identity={identity}
          title="Retail ERP"
          subtitle="Store operations, inventory, bays, purchasing and back office for the retail side of the business."
          actions={
            <Button
              onClick={() => router.refresh()}
              variant="outline"
              className="h-9 gap-2 border-white/10 text-[10px] font-black uppercase tracking-widest hover:bg-white/5"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          }
        />

        {setupWarning ? (
          <Card className="border-amber-500/30 bg-amber-500/5">
            <CardContent className="p-5 text-sm font-bold text-amber-200">{setupWarning}</CardContent>
          </Card>
        ) : null}

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
          {(stats ?? []).map((stat) => {
            const Icon = STAT_ICONS[stat.key] ?? Package;
            return (
              <Card key={stat.key} className="glass-card group border-white/5 transition-all hover:border-white/10">
                <CardContent className="p-6">
                  <div className="mb-4 flex items-center justify-between">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/5 text-primary transition-transform group-hover:scale-110">
                      <Icon className="h-6 w-6" />
                    </div>
                    <Badge variant="outline" className="border-white/5 bg-white/5 text-[9px] font-black uppercase tracking-widest">
                      Today
                    </Badge>
                  </div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">{stat.label}</p>
                  <h3 className="mt-1 text-3xl font-black italic">{stat.value}</h3>
                  <p className="mt-1 text-[10px] uppercase tracking-widest text-foreground/30">{stat.note}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <div>
          <div className="mb-4 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-xl font-black uppercase italic tracking-tighter">
              <Boxes className="h-5 w-5 text-primary" /> Modules
            </h3>
            <span className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
              {modules.length} available for your role
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {modules.map((module) => {
              const Icon = MODULE_ICONS[module.id] ?? Boxes;
              return (
                <Link
                  key={module.id}
                  href={`/admin/erp/${module.id}`}
                  className="group rounded-2xl border border-white/5 bg-white/[0.02] p-5 transition-all hover:border-primary/30 hover:bg-primary/[0.04]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary transition-transform group-hover:scale-105">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-widest text-foreground/50">
                        {module.go ?? module.id}
                      </span>
                      <ArrowRight className="h-4 w-4 text-foreground/20 transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
                    </div>
                  </div>
                  <div className="mt-4 flex items-baseline gap-2">
                    <span className="text-[10px] font-black tabular-nums text-primary">{module.id}.</span>
                    <h4 className="text-base font-black uppercase italic tracking-tight">{module.title}</h4>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs font-medium leading-relaxed text-foreground/50">
                    {MODULE_BLURBS[module.id]}
                  </p>
                  <p className="mt-3 text-[9px] font-black uppercase tracking-widest text-foreground/30">
                    {module.screens} screens
                  </p>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (mode === "menu" && view) {
    const list = items ?? [];
    return (
      <div className="space-y-8">
        <Breadcrumbs items={breadcrumb ?? []} />
        {commandBar}
        <ScreenHeader
          identity={identity}
          title={view.title}
          subtitle={MODULE_BLURBS[view.id] ?? "Select a screen to work in."}
          actions={
            <Badge variant="outline" className="border-white/10 bg-white/5 text-[10px] font-black uppercase tracking-widest text-foreground/50">
              {view.id} · {view.options?.length ?? list.length} screens
            </Badge>
          }
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((child) => (
            <Link
              key={child.id}
              href={`/admin/erp/${child.id.replace(/\./g, "/")}`}
              className="group flex flex-col justify-between rounded-2xl border border-white/5 bg-white/[0.02] p-5 transition-all hover:border-primary/30 hover:bg-primary/[0.04]"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="rounded-lg border border-primary/25 bg-primary/10 px-2 py-1 text-[10px] font-black tabular-nums text-primary">
                  {child.id}
                </span>
                <ArrowRight className="h-4 w-4 text-foreground/20 transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
              </div>
              <h4 className="mt-4 text-sm font-black uppercase italic tracking-tight">{child.title}</h4>
              <p className="mt-1 line-clamp-2 text-[11px] font-medium leading-relaxed text-foreground/45">
                {child.note ?? (child.kind === "menu" ? "Sub-menu" : "Operational screen")}
              </p>
              {child.go ? (
                <span className="mt-3 text-[9px] font-black uppercase tracking-widest text-foreground/25">GO {child.go}</span>
              ) : null}
            </Link>
          ))}
        </div>
      </div>
    );
  }

  if (mode === "denied") {
    return (
      <div className="space-y-8">
        <Breadcrumbs items={breadcrumb ?? []} />
        {commandBar}
        <Card className="border-red-500/30 bg-red-500/5">
          <CardContent className="space-y-3 p-8">
            <Badge className="border-none bg-red-500/15 text-[10px] font-black uppercase tracking-widest text-red-300">
              CPF9802
            </Badge>
            <h3 className="text-2xl font-black uppercase italic tracking-tight text-red-200">Not authorized</h3>
            <p className="max-w-2xl text-sm font-medium leading-relaxed text-red-200/70">
              {view?.message?.text ?? "Your ERP role cannot open this screen."} The attempt was written to the security
              audit log. Ask an administrator to review your ERP role in Admin Tools.
            </p>
            <Button asChild variant="outline" className="mt-2 border-white/10 text-[10px] font-black uppercase tracking-widest">
              <Link href="/admin/erp">Back to the ERP dashboard</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!view) return null;

  return (
    <div className="space-y-6">
      <Breadcrumbs items={breadcrumb ?? []} />
      {commandBar}

      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-lg border border-primary/25 bg-primary/10 px-2 py-1 text-[10px] font-black tabular-nums text-primary">
              {view.id}
            </span>
            <Badge variant="outline" className="border-white/10 bg-white/5 text-[9px] font-black uppercase tracking-widest text-foreground/50">
              {view.mode}
            </Badge>
            <span className="text-[9px] font-black uppercase tracking-widest text-foreground/30">
              {STORE_NAMES[identity.store] ?? identity.store}
            </span>
          </div>
          <h2 className="mt-2 text-2xl font-black uppercase italic tracking-tight sm:text-3xl">{view.title}</h2>
          <p className="mt-1 text-sm font-medium text-foreground/60">
            {view.columns?.length ? "Live records from Supabase." : "Operational screen."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              router.push(`${pathname}${search ? `?q=${encodeURIComponent(search)}` : ""}`);
            }}
            className="relative"
          >
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground/30" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search this screen…"
              className="h-9 w-56 border-white/10 bg-white/5 pl-9 text-xs"
            />
          </form>
          <Button
            variant="outline"
            onClick={() => router.refresh()}
            className="h-9 gap-2 border-white/10 text-[10px] font-black uppercase tracking-widest hover:bg-white/5"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {message ? (
        <div
          role="status"
          className={cn(
            "rounded-xl border px-4 py-3 text-xs font-bold",
            message.tone === "error"
              ? "border-red-500/30 bg-red-500/10 text-red-300"
              : message.tone === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-primary/25 bg-primary/10 text-primary"
          )}
        >
          {message.text}
        </div>
      ) : null}

      {view.columns?.length ? (
        <Card className="glass-card overflow-hidden border-white/5 p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 px-5 py-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
              {view.rows?.length ?? 0} records
            </span>
            <span className="text-[9px] font-black uppercase tracking-widest text-foreground/30">
              2=Change · 4=Delete · 5=Display · 6=Print
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-white/5 bg-white/[0.02]">
                  {view.columns.map((column) => (
                    <th
                      key={column.key}
                      className={cn(
                        "whitespace-nowrap px-5 py-4 text-[10px] font-black uppercase tracking-widest text-foreground/40",
                        column.align === "right" ? "text-right" : "text-left"
                      )}
                    >
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {view.rows?.length ? (
                  view.rows.map((row, index) => (
                    <tr
                      key={index}
                      onClick={() => {
                        // A row fills the field it belongs to: a held ticket
                        // number, an online booking id, or a product code.
                        const hold = row.hold_number ? String(row.hold_number) : "";
                        const booking = row.booking_id ? String(row.booking_id) : "";
                        const code = row.product_code ? String(row.product_code) : "";
                        const invoice = row.invoice_number ? String(row.invoice_number) : "";
                        const has = (name: string) => view.fields?.some((field) => field.name === name);
                        // 1.3 returns work against a posted invoice, so an
                        // invoice row fills the invoice prompt.
                        if (invoice && has("invoice_number")) {
                          setFields((previous) => ({ ...previous, invoice_number: invoice, product_code: "" }));
                          toast.message(`Selected invoice ${invoice}`);
                          return;
                        }
                        if (hold && has("hold_number")) {
                          setFields((previous) => ({ ...previous, hold_number: hold, booking_ref: "" }));
                          toast.message(`Selected ticket ${hold}`);
                          return;
                        }
                        if (booking && has("booking_ref")) {
                          setFields((previous) => ({ ...previous, hold_number: "", booking_ref: booking }));
                          toast.message(`Selected booking ${String(row.ref ?? booking)}`);
                          return;
                        }
                        if (code && has("product_code")) {
                          setFields((previous) => ({ ...previous, product_code: code }));
                          toast.message(`Selected ${code}`);
                        }
                      }}
                      className={cn(
                        "transition-colors hover:bg-white/[0.03]",
                        view.fields?.some((field) =>
                          ["hold_number", "booking_ref", "product_code", "invoice_number"].includes(field.name)
                        )
                          ? "cursor-pointer"
                          : ""
                      )}
                    >
                      {view.columns!.map((column) => (
                        <td
                          key={column.key}
                          className={cn(
                            "whitespace-nowrap px-5 py-4 text-xs font-bold tabular-nums",
                            column.align === "right" ? "text-right text-foreground/70" : "text-foreground/80"
                          )}
                        >
                          {typeof row[column.key] === "number"
                            ? Number(row[column.key]).toLocaleString(undefined, { maximumFractionDigits: 2 })
                            : row[column.key] ?? ""}
                        </td>
                      ))}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={view.columns.length} className="px-5 py-12 text-center">
                      <p className="text-xs font-black uppercase tracking-widest text-foreground/30">No records on file</p>
                      <p className="mt-1 text-[11px] font-medium text-foreground/20">
                        {view.message?.text ?? "Records appear here as soon as they are posted."}
                      </p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {view.lines?.length ? (
        <Card className="glass-card border-white/5 p-0">
          <CardContent className="overflow-x-auto p-6">
            <pre className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground/70">
              {view.lines.join("\n")}
            </pre>
          </CardContent>
        </Card>
      ) : null}

      {view.fields?.length ? (
        <Card className="glass-card border-white/5">
          <CardContent className="p-6 sm:p-8">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black uppercase italic tracking-widest text-white">Entry</h3>
                <p className="mt-1 text-[11px] font-medium text-foreground/40">
                  {view.instructions} Fields marked with a prompt accept the code shown in the list.
                </p>
              </div>
              <Badge variant="outline" className="border-white/10 bg-white/5 text-[9px] font-black uppercase tracking-widest text-foreground/40">
                {view.action}
              </Badge>
            </div>

            <form onSubmit={submit} className="space-y-5">
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {view.fields.map((field) => (
                  <div key={field.name} className="space-y-2">
                    <Label className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
                      {field.label}
                    </Label>
                    {field.options?.length ? (
                      <select
                        value={fields[field.name] ?? ""}
                        onChange={(event) => setFields((previous) => ({ ...previous, [field.name]: event.target.value }))}
                        className="h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-sm font-bold text-white focus:border-primary/50 focus:outline-none"
                      >
                        {field.options.map((option) => (
                          <option key={option} value={option} className="bg-[#0a0a0a]">
                            {option}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Input
                        value={fields[field.name] ?? ""}
                        onChange={(event) => setFields((previous) => ({ ...previous, [field.name]: event.target.value }))}
                        inputMode={field.numeric ? "numeric" : "text"}
                        maxLength={field.maxLength}
                        placeholder={field.hint}
                        className="h-11 border-white/10 bg-white/5 text-sm font-bold tabular-nums"
                      />
                    )}
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-3 border-t border-white/5 pt-5">
                <Button type="submit" disabled={busy} className="blue-gradient h-11 gap-2 px-6 text-[10px] font-black uppercase tracking-widest text-white">
                  {busy ? "Posting…" : view.submitLabel ?? "Enter"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
