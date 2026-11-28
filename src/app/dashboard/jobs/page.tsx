"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Clock,
  CreditCard,
  Loader2,
  Package,
  Truck,
  Wrench,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { attachBookingRelations } from "@/lib/booking-relations";
import { DashboardNav } from "@/components/dashboard/DashboardNav";
import { TechTracking } from "@/components/customer/TechTracking";
import { realBookings } from "@/lib/seeded-jobs";
import { Button } from "@/components/ui/button";
import {
  bookingRef,
  formatDay,
  money,
  paymentMeta,
  statusMeta,
  vehicleLabel,
} from "@/lib/job-view";

type Filter = "all" | "active" | "scheduled" | "completed" | "cancelled";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All jobs" },
  { key: "active", label: "In progress" },
  { key: "scheduled", label: "Scheduled" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
];

const ACTIVE_STATUSES = [
  "pending",
  "confirmed",
  "scheduled",
  "assigned",
  "en_route",
  "arrived",
  "in_progress",
];

export default function JobsPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState<string>("");
  const [bookings, setBookings] = useState<any[]>([]);
  const [itemNames, setItemNames] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    async function load() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          router.push("/login?redirect=/dashboard/jobs");
          return;
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("role, full_name, first_name")
          .eq("id", user.id)
          .maybeSingle();

        if (profile?.role === "admin") {
          router.push("/admin");
          return;
        }
        if (profile?.role === "technician") {
          router.push("/technician");
          return;
        }

        setName(profile?.first_name || profile?.full_name || user.email || "");

        const { data: rows, error } = await supabase
          .from("bookings")
          .select("*")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(60);

        if (error) throw error;

        const withRelations = await attachBookingRelations(supabase, rows || []);
        setBookings(withRelations);

        const ids = withRelations.map((booking) => booking.id);
        if (ids.length > 0) {
          const { data: itemRows } = await supabase
            .from("booking_items")
            .select("booking_id, product_id, service_id")
            .in("booking_id", ids);

          const productIds = Array.from(
            new Set((itemRows || []).map((row: any) => row.product_id).filter(Boolean))
          );
          const serviceIds = Array.from(
            new Set((itemRows || []).map((row: any) => row.service_id).filter(Boolean))
          );

          const [products, services] = await Promise.all([
            productIds.length
              ? supabase.from("products").select("id, name").in("id", productIds)
              : Promise.resolve({ data: [] as any[] }),
            serviceIds.length
              ? supabase.from("services").select("id, name").in("id", serviceIds)
              : Promise.resolve({ data: [] as any[] }),
          ]);

          const names: Record<string, string> = {};
          (products.data || []).forEach((row: any) => (names[row.id] = row.name));
          (services.data || []).forEach((row: any) => (names[row.id] = row.name));

          setItemNames(
            (itemRows || []).reduce((acc: Record<string, string>, row: any) => {
              const label = row.product_id ? names[row.product_id] : names[row.service_id];
              if (label) acc[row.booking_id] = acc[row.booking_id] ? `${acc[row.booking_id]}, ${label}` : label;
              return acc;
            }, {})
          );
        }
      } catch (error: any) {
        console.error("Jobs load error:", error);
        toast.error("Could not load your jobs. Please refresh.");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [router]);

  // The job the customer is watching in real time: one a technician has taken,
  // or a paid, scheduled job still waiting for someone to accept it.
  const trackedJob = useMemo(() => {
    const live = realBookings(bookings);
    const withTech = live.find(
      (booking) =>
        booking.assigned_tech_id &&
        ["confirmed", "assigned", "en_route", "arrived", "in_progress"].includes(
          String(booking.status)
        )
    );
    if (withTech) return withTech;
    return live.find(
      (booking) =>
        !booking.assigned_tech_id &&
        Number(booking.paid_amount || 0) > 0 &&
        Boolean(booking.scheduled_time) &&
        booking.scheduled_time !== "No Installation" &&
        !["completed", "cancelled"].includes(String(booking.status))
    );
  }, [bookings]);

  const stats = useMemo(() => {
    // Seeded map coverage is demo history and must not inflate the balance due.
    const active = realBookings(bookings).filter((b) =>
      ACTIVE_STATUSES.includes(String(b.status))
    );
    const scheduled = active.filter(
      (b) => b.booking_date && b.scheduled_time && b.scheduled_time !== "No Installation"
    );
    const balance = active.reduce(
      (sum, b) => sum + Math.max(0, Number(b.total_amount || 0) - Number(b.paid_amount || 0)),
      0
    );
    return { active: active.length, scheduled: scheduled.length, balance };
  }, [bookings]);

  const visible = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    return bookings.filter((booking) => {
      if (filter === "all") return true;
      if (filter === "active") return ACTIVE_STATUSES.includes(String(booking.status));
      if (filter === "cancelled") return booking.status === "cancelled";
      if (filter === "completed") return booking.status === "completed";
      if (filter === "scheduled") {
        if (!booking.booking_date || !booking.scheduled_time || booking.scheduled_time === "No Installation") {
          return false;
        }
        const date = new Date(booking.booking_date);
        return !Number.isNaN(date.getTime()) && date >= today && booking.status !== "cancelled";
      }
      return true;
    });
  }, [bookings, filter]);

  if (loading) {
    return (
      <div className="flex min-h-[80vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-12 w-12 animate-spin text-primary" />
          <p className="animate-pulse text-xs font-bold uppercase tracking-widest text-foreground/60">
            Loading your jobs…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="space-y-8">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.4em] text-primary">Account</p>
          <h1 className="mt-2 text-4xl font-black uppercase italic tracking-tighter sm:text-5xl">
            Your jobs
          </h1>
          <p className="mt-2 text-sm text-foreground/60">
            {name ? `${name}, every` : "Every"} order, balance and installation in one place.
          </p>
        </div>

        <DashboardNav />

        <div className="grid grid-cols-3 gap-3 sm:gap-4">
          {[
            { label: "Active jobs", value: String(stats.active), icon: Wrench, tone: "text-primary" },
            { label: "Scheduled", value: String(stats.scheduled), icon: CalendarDays, tone: "text-cyan-300" },
            {
              label: "Balance due",
              value: money(stats.balance),
              icon: AlertCircle,
              tone: stats.balance > 0 ? "text-amber-300" : "text-foreground/40",
            },
          ].map((stat) => (
            <div key={stat.label} className="glass-card rounded-2xl border border-white/10 p-4 sm:p-5">
              <stat.icon className={`mb-2 h-5 w-5 ${stat.tone}`} />
              <p className="text-xl font-black italic leading-none sm:text-2xl">{stat.value}</p>
              <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-foreground/40">
                {stat.label}
              </p>
            </div>
          ))}
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {FILTERS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`shrink-0 rounded-full border px-4 py-2 text-[10px] font-black uppercase tracking-widest transition-colors ${
                filter === tab.key
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-white/10 text-foreground/50 hover:border-white/25 hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {trackedJob && <TechTracking bookingId={trackedJob.id} />}

        {visible.length === 0 ? (
          <div className="glass-card rounded-3xl border border-white/10 bg-white/[0.03] p-12 text-center">
            <Package className="mx-auto mb-4 h-12 w-12 text-primary/25" />
            <h2 className="text-xl font-black uppercase tracking-tight">No jobs here yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-foreground/60">
              When you buy gear or book an installation, the job shows up here with its schedule,
              payments and balance.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <Button asChild className="blue-gradient h-11 rounded-xl px-6 font-black uppercase tracking-widest text-white">
                <Link href="/products">Shop products</Link>
              </Button>
              <Button asChild variant="outline" className="h-11 rounded-xl border-white/10 px-6 font-black uppercase tracking-widest">
                <Link href="/book">Book an installation</Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {visible.map((booking) => {
              const status = statusMeta(booking.status);
              const payment = paymentMeta(booking.payment_status);
              const total = Number(booking.total_amount || 0);
              const paid = Number(booking.paid_amount || 0);
              const balance = Math.max(0, total - paid);
              const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
              const vehicle = vehicleLabel(booking);
              const isInstall = Boolean(booking.scheduled_time && booking.scheduled_time !== "No Installation");
              const title =
                booking.service?.name ||
                itemNames[booking.id] ||
                booking.install_type ||
                "Order";

              return (
                <div
                  key={booking.id}
                  className="glass-card rounded-3xl border border-white/10 p-5 transition-colors hover:border-primary/40 sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">
                        Job {bookingRef(booking.id)} · placed {formatDay(booking.created_at)}
                      </p>
                      <h2 className="mt-1 truncate text-xl font-black uppercase tracking-tight">
                        {title}
                      </h2>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-bold uppercase tracking-widest text-foreground/45">
                        {vehicle && <span>{vehicle}</span>}
                        {isInstall ? (
                          <span className="flex items-center gap-1.5">
                            <Clock className="h-3 w-3 text-primary" />
                            {formatDay(booking.booking_date)} · {booking.scheduled_time}
                          </span>
                        ) : (
                          <span className="flex items-center gap-1.5">
                            <Truck className="h-3 w-3 text-primary" /> Shipping order
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <span className={`rounded-full border px-3 py-1 text-[9px] font-black uppercase tracking-widest ${status.className}`}>
                        {status.label}
                      </span>
                      <span className={`rounded-full border px-3 py-1 text-[9px] font-black uppercase tracking-widest ${payment.className}`}>
                        {payment.label}
                      </span>
                    </div>
                  </div>

                  <div className="mt-5">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-foreground/45">
                      <span>
                        {money(paid)} of {money(total)} paid
                      </span>
                      <span>{balance > 0.004 ? `${money(balance)} due` : "Settled"}</span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-primary to-cyan-400 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="mt-5 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <Link
                      href={`/dashboard/jobs/${booking.id}`}
                      className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-primary hover:underline"
                    >
                      Open job <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <div className="flex flex-wrap gap-2">
                      {balance > 0.004 && (
                        <Button asChild className="blue-gradient h-10 rounded-xl px-5 text-[10px] font-black uppercase tracking-widest text-white">
                          <Link href={`/checkout/${booking.id}`}>
                            <CreditCard className="mr-2 h-3.5 w-3.5" /> Pay balance
                          </Link>
                        </Button>
                      )}
                      <Button
                        asChild
                        variant="outline"
                        className="h-10 rounded-xl border-white/10 px-5 text-[10px] font-black uppercase tracking-widest"
                      >
                        <Link href={`/dashboard/jobs/${booking.id}`}>Details</Link>
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
