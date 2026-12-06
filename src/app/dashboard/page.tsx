"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { isStaffRole, roleHome } from "@/lib/roles";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  Loader2,
  Package,
  Calendar,
  Settings,
  LogOut,
  CreditCard,
  Clock,
  Wrench,
  Truck,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { attachBookingRelations } from "@/lib/booking-relations";
import { DashboardNav } from "@/components/dashboard/DashboardNav";
import { formatStamp, money, paymentMeta, statusMeta } from "@/lib/job-view";
import { realBookings } from "@/lib/seeded-jobs";

type BookingItemLine = {
  booking_id: string;
  quantity: number;
  price: number;
  name: string;
  isService: boolean;
};

export default function DashboardPage() {
  const [user, setUser] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [items, setItems] = useState<BookingItemLine[]>([]);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    async function load() {
      try {
        const { data: { user: authUser }, error: authError } = await supabase.auth.getUser();

        if (authError || !authUser) {
          router.push("/login?redirect=/dashboard");
          return;
        }

        const { data: profileData, error: profileError } = await supabase
          .from("profiles")
          .select("role, full_name, first_name")
          .eq("id", authUser.id)
          .single();

        if (profileError) {
          console.error("Error fetching profile:", profileError);
        }

        // Staff sign in on the same page but work somewhere else.
        if (isStaffRole(profileData?.role)) {
          router.push(roleHome(profileData?.role));
          return;
        }

        setUser(authUser);
        setProfile(profileData || null);

        const { data: bookingRows, error: bookingsError } = await supabase
          .from("bookings")
          .select("*")
          .eq("user_id", authUser.id)
          .order("created_at", { ascending: false })
          .limit(12);

        if (bookingsError) throw bookingsError;

        const withRelations = await attachBookingRelations(supabase, bookingRows || []);
        setBookings(withRelations);

        // Line items are looked up explicitly: bookings have no declared
        // foreign keys, so embedded product selects fail.
        const bookingIds = withRelations.map((booking) => booking.id);
        if (bookingIds.length === 0) return;

        const { data: itemRows } = await supabase
          .from("booking_items")
          .select("booking_id, quantity, price, product_id, service_id")
          .in("booking_id", bookingIds);

        const productIds = Array.from(new Set((itemRows || []).map((row) => row.product_id).filter(Boolean)));
        const serviceIds = Array.from(new Set((itemRows || []).map((row) => row.service_id).filter(Boolean)));

        const [productsRes, servicesRes] = await Promise.all([
          productIds.length ? supabase.from("products").select("id, name").in("id", productIds) : Promise.resolve({ data: [] as any[] }),
          serviceIds.length ? supabase.from("services").select("id, name").in("id", serviceIds) : Promise.resolve({ data: [] as any[] }),
        ]);

        const productNames = new Map((productsRes.data || []).map((row: any) => [row.id, row.name]));
        const serviceNames = new Map((servicesRes.data || []).map((row: any) => [row.id, row.name]));

        setItems(
          (itemRows || []).map((row: any) => ({
            booking_id: row.booking_id,
            quantity: Number(row.quantity || 1),
            price: Number(row.price || 0),
            isService: Boolean(row.service_id),
            name:
              productNames.get(row.product_id) ||
              serviceNames.get(row.service_id) ||
              (row.service_id ? "Installation service" : "Product"),
          }))
        );
      } catch (err) {
        console.error("Error loading dashboard:", err);
        toast.error("Failed to load dashboard. Please try again.");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [router]);

  // Seeded map coverage never counts towards the customer's paid or due totals.
  const activeBookings = useMemo(
    () => realBookings(bookings).filter((booking) => booking.status !== "cancelled"),
    [bookings]
  );
  const currentOrder = activeBookings[0] || null;
  const recentOrders = activeBookings.slice(1, 4);

  const totals = useMemo(() => {
    const paid = activeBookings.reduce((sum, booking) => sum + Number(booking.paid_amount || 0), 0);
    const due = activeBookings.reduce(
      (sum, booking) => sum + Math.max(0, Number(booking.total_amount || 0) - Number(booking.paid_amount || 0)),
      0
    );
    return { orders: bookings.length, paid, due };
  }, [activeBookings, bookings]);

  const upcomingAppointments = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return activeBookings
      .filter((booking) => {
        if (!booking.booking_date) return false;
        if (!booking.scheduled_time || booking.scheduled_time === "No Installation") return false;
        const date = new Date(booking.booking_date);
        return !Number.isNaN(date.getTime()) && date >= today;
      })
      .sort((a, b) => new Date(a.booking_date).getTime() - new Date(b.booking_date).getTime())
      .slice(0, 3);
  }, [activeBookings]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    toast.success("Logged out successfully");
    window.location.assign("/");
  };

  if (loading) {
    return (
      <div className="flex min-h-[80vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-12 w-12 animate-spin text-primary" />
          <p className="text-foreground/60 animate-pulse uppercase tracking-widest font-bold text-xs">Initializing Dashboard...</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const displayName = profile?.first_name || profile?.full_name || user.email;
  const currentOrderItems = currentOrder ? items.filter((item) => item.booking_id === currentOrder.id) : [];
  const currentBalance = currentOrder
    ? Math.max(0, Number(currentOrder.total_amount || 0) - Number(currentOrder.paid_amount || 0))
    : 0;

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="space-y-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-white/10 pb-8">
          <div>
            <h1 className="text-4xl font-black uppercase italic tracking-tighter">My Account</h1>
            <p className="text-foreground/60 mt-1">
              Welcome back, <span className="text-primary font-bold">{displayName}</span>
            </p>
          </div>
          <Button variant="outline" onClick={handleLogout} className="w-fit border-white/10 bg-white/5 hover:bg-red-500/10 hover:text-red-500 rounded-xl gap-2 font-bold uppercase tracking-widest text-xs h-12 px-6">
            <LogOut className="h-4 w-4" />
            Logout
          </Button>
        </div>

        <DashboardNav />

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: "Orders", value: String(totals.orders), icon: Package, tone: "text-primary" },
            { label: "Paid to date", value: money(totals.paid), icon: CreditCard, tone: "text-green-400" },
            { label: "Balance due", value: money(totals.due), icon: AlertCircle, tone: totals.due > 0 ? "text-amber-400" : "text-foreground/40" },
            { label: "Upcoming appointments", value: String(upcomingAppointments.length), icon: Calendar, tone: "text-primary" },
          ].map((stat) => (
            <div key={stat.label} className="glass-card rounded-2xl border border-white/10 p-5">
              <stat.icon className={`h-5 w-5 mb-3 ${stat.tone}`} />
              <p className="text-2xl font-black italic leading-none">{stat.value}</p>
              <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-foreground/40">{stat.label}</p>
            </div>
          ))}
        </div>

        <div id="orders" className="scroll-mt-32">
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 className="text-xs font-black uppercase tracking-widest text-primary">Current order</h2>
            <Link href="/dashboard/jobs" className="text-[9px] font-black uppercase tracking-widest text-primary hover:underline">
              View every job
            </Link>
          </div>

          {currentOrder ? (
            <div className="glass-card rounded-3xl border border-white/10 p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">
                    Order #{String(currentOrder.id).slice(0, 8).toUpperCase()}
                  </p>
                  <h3 className="mt-1 text-xl font-black uppercase tracking-tight">
                    {currentOrder.service?.name || currentOrder.install_type || "Product order"}
                  </h3>
                  <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-foreground/45">
                    Placed {formatStamp(currentOrder.created_at)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className={`rounded-full border px-3 py-1 text-[9px] font-black uppercase tracking-widest ${statusMeta(currentOrder.status).className}`}>
                    {statusMeta(currentOrder.status).label}
                  </span>
                  <span className={`rounded-full border px-3 py-1 text-[9px] font-black uppercase tracking-widest ${paymentMeta(currentOrder.payment_status).className}`}>
                    {paymentMeta(currentOrder.payment_status).label}
                  </span>
                </div>
              </div>

              {currentOrderItems.length > 0 && (
                <div className="mt-5 space-y-2 border-t border-white/10 pt-4">
                  {currentOrderItems.map((item, index) => (
                    <div key={`${item.booking_id}-${index}`} className="flex items-center justify-between gap-3 text-sm">
                      <span className="flex items-center gap-2 text-foreground/70">
                        {item.isService ? <Wrench className="h-3.5 w-3.5 text-primary" /> : <Truck className="h-3.5 w-3.5 text-foreground/40" />}
                        {item.name}
                        <span className="text-[10px] font-black text-foreground/35">×{item.quantity}</span>
                      </span>
                      <span className="font-bold text-foreground/70">{money(item.price * item.quantity)}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-5 grid gap-3 border-t border-white/10 pt-4 sm:grid-cols-3">
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Order total</p>
                  <p className="text-lg font-black italic">{money(currentOrder.total_amount)}</p>
                </div>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Paid</p>
                  <p className="text-lg font-black italic text-green-400">{money(currentOrder.paid_amount)}</p>
                </div>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Balance due</p>
                  <p className={`text-lg font-black italic ${currentBalance > 0 ? "text-amber-400" : "text-foreground/40"}`}>{money(currentBalance)}</p>
                </div>
              </div>

              <div className="mt-5 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-[10px] font-bold uppercase tracking-widest text-foreground/45">
                  {currentOrder.scheduled_time && currentOrder.scheduled_time !== "No Installation" ? (
                    <span className="flex items-center gap-2">
                      <Clock className="h-3.5 w-3.5 text-primary" />
                      {formatStamp(currentOrder.booking_date)} · {currentOrder.scheduled_time}
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Truck className="h-3.5 w-3.5 text-primary" />
                      {currentOrder.payment_status === "paid" ? "Shipping order — paid and releasing" : "Ships once the balance is paid"}
                    </span>
                  )}
                </div>
                {currentBalance > 0.004 && (
                  <Button asChild className="blue-gradient h-11 rounded-xl px-5 text-[10px] font-black uppercase tracking-widest text-white">
                    <Link href={`/checkout/${currentOrder.id}`}>
                      <CreditCard className="mr-2 h-4 w-4" /> Pay balance
                    </Link>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="glass-card rounded-3xl border border-white/10 bg-white/5 p-10 text-center">
              <Package className="mx-auto mb-4 h-12 w-12 text-primary/25" />
              <h3 className="text-xl font-black uppercase">No orders yet</h3>
              <p className="mx-auto mt-2 max-w-md text-sm text-foreground/60">
                Purchases and installations show up here as soon as you check out, along with any balance still due.
              </p>
              <Button asChild className="blue-gradient mt-6 h-12 rounded-xl px-8 font-black uppercase tracking-widest text-white shadow-xl shadow-primary/20">
                <Link href="/products">Shop products</Link>
              </Button>
            </div>
          )}
        </div>

        {recentOrders.length > 0 && (
          <div>
            <h2 className="mb-4 text-xs font-black uppercase tracking-widest text-primary">Recent purchases</h2>
            <div className="space-y-2">
              {recentOrders.map((order) => {
                const orderItems = items.filter((item) => item.booking_id === order.id);
                return (
                  <Link
                    key={order.id}
                    href={`/dashboard/jobs/${order.id}`}
                    className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/5 px-5 py-4 transition-colors hover:border-primary/40"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold">
                        {orderItems.length > 0 ? orderItems.map((item) => item.name).join(", ") : order.service?.name || order.install_type || "Order"}
                      </p>
                      <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">
                        {formatStamp(order.created_at)} · {paymentMeta(order.payment_status).label}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm font-black italic">{money(order.total_amount)}</span>
                      <ChevronRight className="h-4 w-4 text-foreground/30" />
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 className="text-xs font-black uppercase tracking-widest text-primary">Upcoming appointments</h2>
            <Link href="/dashboard/jobs" className="text-[9px] font-black uppercase tracking-widest text-primary hover:underline">
              Manage bookings
            </Link>
          </div>
          {upcomingAppointments.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {upcomingAppointments.map((appointment) => (
                <div key={appointment.id} className="glass-card rounded-2xl border border-white/10 p-5">
                  <p className="flex items-center gap-2 text-sm font-black uppercase tracking-tight">
                    <Calendar className="h-4 w-4 text-primary" />
                    {formatStamp(appointment.booking_date)}
                  </p>
                  <p className="mt-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-foreground/50">
                    <Clock className="h-3.5 w-3.5 text-primary/70" />
                    {appointment.scheduled_time}
                  </p>
                  <p className="mt-3 text-[10px] font-bold uppercase tracking-widest text-foreground/45">
                    {appointment.service?.name || appointment.install_type || "Installation"}
                  </p>
                  {appointment.address && (
                    <p className="mt-1 text-[10px] text-foreground/40">
                      {appointment.address.street}, {appointment.address.city}
                    </p>
                  )}
                  <p className="mt-3 flex items-center gap-2 text-[9px] font-black uppercase tracking-widest text-green-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {appointment.payment_status === "paid" ? "Paid in full" : `${money(appointment.paid_amount)} paid · ${money(Math.max(0, Number(appointment.total_amount || 0) - Number(appointment.paid_amount || 0)))} due on arrival`}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-white/10 bg-white/5 px-5 py-6 text-sm text-foreground/50">
              Nothing scheduled. Installations you book with a 30% down payment appear here with their time window.
              <Button asChild variant="outline" className="ml-0 mt-4 h-10 rounded-xl border-white/10 text-[9px] font-black uppercase tracking-widest sm:ml-4">
                <Link href="/book">Schedule service</Link>
              </Button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Link href="/dashboard/jobs" className="glass-card group rounded-2xl border border-white/10 p-6 transition-all hover:border-primary/50">
            <Package className="mb-3 h-7 w-7 text-primary transition-transform group-hover:scale-110" />
            <h3 className="text-sm font-bold uppercase tracking-tight">My jobs</h3>
            <p className="mt-1 text-xs text-foreground/60">Every job, its schedule and what is left to pay.</p>
          </Link>
          <Link href="/book" className="glass-card group rounded-2xl border border-white/10 p-6 transition-all hover:border-primary/50">
            <Calendar className="mb-3 h-7 w-7 text-primary transition-transform group-hover:scale-110" />
            <h3 className="text-sm font-bold uppercase tracking-tight">Book a service</h3>
            <p className="mt-1 text-xs text-foreground/60">Pick a package and an install window.</p>
          </Link>
          <Link href="/dashboard/payment-methods" className="glass-card group rounded-2xl border border-white/10 p-6 transition-all hover:border-primary/50">
            <CreditCard className="mb-3 h-7 w-7 text-primary transition-transform group-hover:scale-110" />
            <h3 className="text-sm font-bold uppercase tracking-tight">Payment methods</h3>
            <p className="mt-1 text-xs text-foreground/60">Saved cards, defaults and one-tap balance payments.</p>
          </Link>
          <Link href="/dashboard/profile" className="glass-card group rounded-2xl border border-white/10 p-6 transition-all hover:border-primary/50">
            <Settings className="mb-3 h-7 w-7 text-primary transition-transform group-hover:scale-110" />
            <h3 className="text-sm font-bold uppercase tracking-tight">Settings</h3>
            <p className="mt-1 text-xs text-foreground/60">Vehicles, addresses and account details.</p>
          </Link>
        </div>

      </motion.div>
    </div>
  );
}
