"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  Clock,
  CreditCard,
  Loader2,
  MapPin,
  Phone,
  Receipt,
  ShieldCheck,
  Truck,
  User,
  Wrench,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fetchBookingWithRelations } from "@/lib/booking-relations";
import { DashboardNav } from "@/components/dashboard/DashboardNav";
import { Button } from "@/components/ui/button";
import {
  BUSINESS_PHONE_DISPLAY,
  BUSINESS_PHONE_TEL,
  SUPPORT_EMAIL,
} from "@/lib/business-contact";
import {
  bookingRef,
  formatDay,
  formatStamp,
  jobTimeline,
  money,
  paymentMeta,
  planLabel,
  statusMeta,
  vehicleLabel,
} from "@/lib/job-view";

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  deposit: "Down payment",
  full: "Payment in full",
  balance: "Balance payment",
  partial: "Partial payment",
  split: "Split payment",
  manual: "Manual payment",
  arrival_fee: "Arrival fee",
  restocking_fee: "Restocking fee",
  store_credit: "Store credit applied",
  refund: "Refund",
  dispute: "Dispute hold",
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  card: "Card",
  cash: "Cash",
  check: "Check",
  other: "Other",
  store_credit: "Store credit",
};

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  succeeded: "Completed",
  pending: "Processing",
  failed: "Failed",
};

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const bookingId = Array.isArray(params?.id) ? params.id[0] : params?.id;

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [booking, setBooking] = useState<any>(null);
  const [items, setItems] = useState<{ name: string; quantity: number; price: number; isService: boolean }[]>([]);
  const [payments, setPayments] = useState<any[]>([]);

  useEffect(() => {
    if (!bookingId) return;

    async function load() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          router.push(`/login?redirect=/dashboard/jobs/${bookingId}`);
          return;
        }

        const { booking: record, error } = await fetchBookingWithRelations(supabase, bookingId);
        if (error || !record || record.user_id !== user.id) {
          setNotFound(true);
          return;
        }

        setBooking(record);

        const [itemResult, paymentResult] = await Promise.all([
          supabase
            .from("booking_items")
            .select("quantity, price, product_id, service_id")
            .eq("booking_id", bookingId),
          supabase
            .from("booking_payments")
            .select("amount, payment_type, status, payment_method, notes, created_at")
            .eq("booking_id", bookingId)
            .order("created_at", { ascending: true }),
        ]);

        const itemRows = itemResult.data || [];
        const productIds = Array.from(new Set(itemRows.map((row: any) => row.product_id).filter(Boolean)));
        const serviceIds = Array.from(new Set(itemRows.map((row: any) => row.service_id).filter(Boolean)));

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

        setItems(
          itemRows.map((row: any) => ({
            name:
              (row.product_id && names[row.product_id]) ||
              (row.service_id && names[row.service_id]) ||
              (row.service_id ? "Installation service" : "Product"),
            quantity: Number(row.quantity || 1),
            price: Number(row.price || 0),
            isService: Boolean(row.service_id),
          }))
        );

        setPayments(paymentResult.data || []);
      } catch (error) {
        console.error("Job detail error:", error);
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [bookingId, router]);

  const totals = useMemo(() => {
    const total = Number(booking?.total_amount || 0);
    const paid = Number(booking?.paid_amount || 0);
    return { total, paid, balance: Math.max(0, total - paid) };
  }, [booking]);

  const downloadReceipt = () => {
    if (!booking) return;
    const lines = [
      "MAP Mobile — Payment Receipt",
      `Order: ${booking.id}`,
      `Customer: ${booking.customer_legal_name || booking.customer_email || "Guest"}`,
      `Date: ${formatStamp(new Date().toISOString())}`,
      "",
      ...items.map((item) => `${item.name} x${item.quantity}: ${money(item.price * item.quantity)}`),
      "",
      ...payments.map((row) => {
        const type = PAYMENT_TYPE_LABELS[row.payment_type] || "Payment";
        const method = PAYMENT_METHOD_LABELS[row.payment_method] || row.payment_method || "";
        const status = row.status && row.status !== "succeeded" ? ` (${PAYMENT_STATUS_LABELS[row.status] || row.status})` : "";
        return `${formatStamp(row.created_at)} — ${type} · ${method}${status}: ${money(row.amount)}`;
      }),
      "",
      `Total: ${money(totals.total)}`,
      `Paid: ${money(totals.paid)}`,
      `Balance due: ${money(totals.balance)}`,
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `receipt-${booking.id.slice(0, 8)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="flex min-h-[80vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-12 w-12 animate-spin text-primary" />
          <p className="animate-pulse text-xs font-bold uppercase tracking-widest text-foreground/60">
            Loading job…
          </p>
        </div>
      </div>
    );
  }

  if (notFound || !booking) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center px-4 text-center">
        <Wrench className="mb-5 h-12 w-12 text-primary/30" />
        <h1 className="text-2xl font-black uppercase tracking-tight">Job not found</h1>
        <p className="mt-2 text-sm text-foreground/60">
          This job is not on your account. If you just checked out, give it a moment and refresh your jobs.
        </p>
        <Button asChild className="blue-gradient mt-6 h-11 rounded-xl px-6 font-black uppercase tracking-widest text-white">
          <Link href="/dashboard/jobs">Back to my jobs</Link>
        </Button>
      </div>
    );
  }

  const status = statusMeta(booking.status);
  const payment = paymentMeta(booking.payment_status);
  const vehicle = vehicleLabel(booking);
  const title = booking.service?.name || booking.install_type || "Order";
  const timeline = jobTimeline(booking);
  const plan = planLabel(booking.metadata?.payment_plan);
  const hasAppointment = Boolean(booking.booking_date) && booking.scheduled_time !== "No Installation";
  const address = booking.address;
  const fullAddress = address
    ? [address.street, address.city, address.state, address.zip].filter(Boolean).join(", ")
    : booking.service_address;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="space-y-6">
        <div>
          <Link
            href="/dashboard/jobs"
            className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-foreground/45 transition-colors hover:text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> All jobs
          </Link>
        </div>

        <DashboardNav />

        <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-primary/15 via-card to-card p-6 sm:p-8">
          <div className="absolute -right-24 -top-24 h-64 w-64 rounded-full bg-primary/20 blur-[100px]" />
          <div className="relative z-10 flex flex-wrap items-start justify-between gap-6">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-foreground/45">
                Job {bookingRef(booking.id)} · placed {formatDay(booking.created_at)}
              </p>
              <h1 className="mt-2 text-3xl font-black uppercase italic tracking-tighter sm:text-4xl">
                {title}
              </h1>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className={`rounded-full border px-3 py-1 text-[9px] font-black uppercase tracking-widest ${status.className}`}>
                  {status.label}
                </span>
                <span className={`rounded-full border px-3 py-1 text-[9px] font-black uppercase tracking-widest ${payment.className}`}>
                  {payment.label}
                </span>
                <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-foreground/60">
                  {plan}
                </span>
              </div>
            </div>

            <div className="space-y-2 text-[10px] font-bold uppercase tracking-widest text-foreground/55">
              {vehicle && (
                <p className="flex items-center gap-2">
                  <Truck className="h-3.5 w-3.5 text-primary" /> {vehicle}
                </p>
              )}
              <p className="flex items-center gap-2">
                <CalendarDays className="h-3.5 w-3.5 text-primary" />
                {hasAppointment ? `${formatDay(booking.booking_date)} · ${booking.scheduled_time}` : "Shipping order"}
              </p>
              {fullAddress && (
                <p className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span className="max-w-xs leading-relaxed">{fullAddress}</span>
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <section className="glass-card rounded-3xl border border-white/10 p-6">
              <h2 className="text-xs font-black uppercase tracking-widest text-primary">Progress</h2>
              <ol className="mt-5 space-y-4">
                {timeline.map((step, index) => (
                  <li key={step.key} className="flex gap-4">
                    <div className="flex flex-col items-center">
                      <span
                        className={`flex h-7 w-7 items-center justify-center rounded-full border text-[10px] font-black ${
                          step.state === "done"
                            ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-300"
                            : step.state === "current"
                              ? "border-primary bg-primary text-white"
                              : "border-white/15 bg-white/5 text-foreground/30"
                        }`}
                      >
                        {step.state === "done" ? <Check className="h-3.5 w-3.5" /> : index + 1}
                      </span>
                      {index < timeline.length - 1 && (
                        <span className={`mt-1 h-8 w-px ${step.state === "todo" ? "bg-white/10" : "bg-primary/40"}`} />
                      )}
                    </div>
                    <div className="pb-1">
                      <p className="text-sm font-black uppercase tracking-tight">{step.label}</p>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                        {step.detail}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            {items.length > 0 && (
              <section className="glass-card rounded-3xl border border-white/10 p-6">
                <h2 className="text-xs font-black uppercase tracking-widest text-primary">What you ordered</h2>
                <div className="mt-4 space-y-2">
                  {items.map((item, index) => (
                    <div
                      key={`${item.name}-${index}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-4 py-3"
                    >
                      <span className="flex items-center gap-2 text-sm font-bold">
                        {item.isService ? (
                          <Wrench className="h-3.5 w-3.5 text-primary" />
                        ) : (
                          <Truck className="h-3.5 w-3.5 text-foreground/40" />
                        )}
                        {item.name}
                        <span className="text-[10px] font-black text-foreground/35">×{item.quantity}</span>
                      </span>
                      <span className="text-sm font-black italic">{money(item.price * item.quantity)}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="glass-card rounded-3xl border border-white/10 p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xs font-black uppercase tracking-widest text-primary">Payments</h2>
                <div className="flex items-center gap-2">
                  {payments.length > 0 && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={downloadReceipt}
                      className="h-8 border-white/10 text-[9px] font-black uppercase tracking-widest"
                    >
                      Download receipt
                    </Button>
                  )}
                  <Receipt className="h-4 w-4 text-foreground/30" />
                </div>
              </div>

              {payments.length === 0 ? (
                <p className="mt-4 text-sm text-foreground/50">
                  No payments recorded yet. Anything you pay appears here with its date and type.
                </p>
              ) : (
                <div className="mt-4 divide-y divide-white/5">
                  {payments.map((row, index) => (
                    <div key={index} className="flex items-start justify-between gap-3 py-3">
                      <div>
                        <p className="text-sm font-bold">
                          {PAYMENT_TYPE_LABELS[row.payment_type] || "Payment"}
                        </p>
                        <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                          {formatStamp(row.created_at)}
                          {row.payment_method
                            ? ` · ${PAYMENT_METHOD_LABELS[row.payment_method] || row.payment_method}`
                            : ""}
                          {row.status && row.status !== "succeeded"
                            ? ` · ${PAYMENT_STATUS_LABELS[row.status] || row.status}`
                            : ""}
                        </p>
                        {row.notes && Number(row.amount) < 0 && (
                          <p className="mt-1 text-[10px] text-foreground/40">{row.notes}</p>
                        )}
                      </div>
                      <span className={`text-sm font-black italic ${Number(row.amount) < 0 ? "text-amber-300" : "text-emerald-300"}`}>
                        {money(row.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="space-y-5">
            <section className="glass-card rounded-3xl border border-white/10 p-6">
              <h2 className="text-xs font-black uppercase tracking-widest text-primary">Balance</h2>
              <dl className="mt-4 space-y-3">
                <div className="flex items-baseline justify-between">
                  <dt className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Job total</dt>
                  <dd className="text-lg font-black italic">{money(totals.total)}</dd>
                </div>
                <div className="flex items-baseline justify-between">
                  <dt className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Paid</dt>
                  <dd className="text-lg font-black italic text-emerald-300">{money(totals.paid)}</dd>
                </div>
                <div className="flex items-baseline justify-between border-t border-white/10 pt-3">
                  <dt className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Due now</dt>
                  <dd className={`text-2xl font-black italic ${totals.balance > 0.004 ? "text-amber-300" : "text-foreground/40"}`}>
                    {money(totals.balance)}
                  </dd>
                </div>
              </dl>

              {totals.balance > 0.004 ? (
                <Button asChild className="blue-gradient mt-5 h-12 w-full rounded-xl text-[10px] font-black uppercase tracking-widest text-white">
                  <Link href={`/checkout/${booking.id}`}>
                    <CreditCard className="mr-2 h-4 w-4" /> Pay {money(totals.balance)}
                  </Link>
                </Button>
              ) : (
                <p className="mt-5 flex items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-emerald-300">
                  <ShieldCheck className="h-4 w-4" /> Paid in full
                </p>
              )}

              <Link
                href="/dashboard/payment-methods"
                className="mt-4 flex items-center justify-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-foreground/45 hover:text-primary"
              >
                <CreditCard className="h-3.5 w-3.5" /> Manage saved cards
              </Link>
            </section>

            {booking.assigned_tech && (
              <section className="glass-card rounded-3xl border border-white/10 p-6">
                <h2 className="text-xs font-black uppercase tracking-widest text-primary">Your technician</h2>
                <div className="mt-4 flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10">
                    <User className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-black uppercase tracking-tight">
                      {booking.assigned_tech.full_name || "Assigned technician"}
                    </p>
                    {booking.assigned_tech.map_id && (
                      <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                        Map ID {booking.assigned_tech.map_id}
                      </p>
                    )}
                  </div>
                </div>
              </section>
            )}

            <section className="glass-card rounded-3xl border border-white/10 p-6">
              <h2 className="text-xs font-black uppercase tracking-widest text-primary">Need a hand?</h2>
              <p className="mt-3 text-xs leading-relaxed text-foreground/55">
                Questions about this job, the schedule or the final balance? Our team answers quickly.
              </p>
              <div className="mt-4 space-y-2">
                <a
                  href={`mailto:${SUPPORT_EMAIL}`}
                  className="flex items-center gap-2 text-xs font-bold text-foreground/70 hover:text-primary"
                >
                  <Clock className="h-3.5 w-3.5" /> {SUPPORT_EMAIL}
                </a>
                <a
                  href={BUSINESS_PHONE_TEL}
                  className="flex items-center gap-2 text-xs font-bold text-foreground/70 hover:text-primary"
                >
                  <Phone className="h-3.5 w-3.5" /> {BUSINESS_PHONE_DISPLAY}
                </a>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
