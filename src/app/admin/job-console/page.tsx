"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Search,
  Loader2,
  ClipboardList,
  Phone,
  Mail,
  Car,
  CalendarClock,
  Wallet,
  ReceiptText,
  UserCog,
  Store,
  RotateCcw,
  Gift,
  ArrowLeft,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { formatActivity, formatCalendarDay } from "@/lib/datetime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { TechTracking } from "@/components/customer/TechTracking";
import { SplitPaymentPanel } from "@/components/admin/SplitPaymentPanel";

type JobRow = {
  id: string;
  customer_legal_name: string | null;
  customer_email: string | null;
  customer_number: string | null;
  customer_phone: string | null;
  booking_date: string | null;
  scheduled_time: string | null;
  status: string;
  payment_status: string;
  total_amount: number | null;
  paid_amount: number | null;
  install_type: string | null;
  technician_name: string | null;
  /** Late-change and price-edit markers live here. */
  metadata?: Record<string, any> | null;
};

type Payment = {
  id: string;
  amount: number;
  payment_intent_id: string;
  payment_method: string | null;
  payment_type: string | null;
  performed_by: string | null;
  /** Resolved by the API: the operator's name, or their email as a fallback. */
  performed_by_name?: string | null;
  status: string;
  notes: string | null;
  created_at: string;
  refund_request_id?: string | null;
  provider_refund_id?: string | null;
  credit_id?: string | null;
};

type Detail = {
  job: JobRow & {
    id: string;
    user_id: string | null;
    service_address: string | null;
    vehicle_year: string | null;
    vehicle_make: string | null;
    vehicle_model: string | null;
    technician_notes: string | null;
    elapsed_time: string | null;
    start_time: string | null;
    completion_time: string | null;
    assigned_tech_id: string | null;
    profile: { id: string; full_name: string | null; phone_number: string | null; customer_number: string | null } | null;
    vehicle: Record<string, unknown> | null;
    service: { name: string } | null;
    salesman: string | null;
    sale_channel: string | null;
    sale_reference: string | null;
    is_cash_sale: boolean;
    ops_log: { at: string; by: string; role: string; action: string; detail: string }[];
  };
  payments: Payment[];
  technicians: { id: string; full_name: string | null }[];
  history: JobRow[];
  loyalty: {
    jobs: number;
    paidJobs: number;
    cancelled: number;
    lifetimeValue: number;
    firstVisit: string | null;
    lastVisit: string | null;
    averageTicket: number;
  };
  identityMatches: { byAccount: number; byEmail: number; byPhone: number };
};

async function authHeader() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return (session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) as Record<string, string>;
}

const money = (value: number | null | undefined) => `$${Number(value || 0).toFixed(2)}`;
/**
 * booking_date arrives either as `YYYY-MM-DD` or as a full timestamp
 * (`2026-11-27T00:00:00+00:00`), and appending a time to the timestamp produced
 * "Invalid Date" on every row. Take the calendar day and read it at local noon,
 * which is also the only reading that survives a timezone offset.
 */
const dateLabel = (value: string | null | undefined) => formatCalendarDay(value);

export default function JobConsolePage() {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<JobRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const refundRequestRef = useRef<{ key: string; id: string } | null>(null);

  const [payment, setPayment] = useState({ amount: "", method: "cash", creditCode: "", salesman: "", note: "" });
  const [adjust, setAdjust] = useState({ amount: "", mode: "refund", tender: "auto", reason: "" });
  const [schedule, setSchedule] = useState({ date: "", time: "" });
  const [sale, setSale] = useState({ salesman: "", channel: "in_store_cash", reference: "" });

  const search = async () => {
    if (!q.trim()) return;
    setSearching(true);
    try {
      const res = await fetch(`/api/admin/job-console?q=${encodeURIComponent(q.trim())}`, {
        headers: await authHeader(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Search failed");
        return;
      }
      setResults(data.results || []);
      if ((data.results || []).length === 0) toast.message("No jobs matched");
    } finally {
      setSearching(false);
    }
  };

  const open = useCallback(async (id: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/admin/job-console?id=${id}`, { headers: await authHeader() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not load the job");
        return;
      }
      setDetail(data);
      setSale({
        salesman: data.job.salesman || "",
        channel: data.job.sale_channel || "in_store_cash",
        reference: data.job.sale_reference || "",
      });
      setSchedule({
        date: data.job.booking_date ? String(data.job.booking_date).slice(0, 10) : "",
        time: data.job.scheduled_time && data.job.scheduled_time !== "No Installation" ? data.job.scheduled_time : "",
      });
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const act = async (
    action: string,
    payload: Record<string, unknown>,
    success: string
  ): Promise<{ ok: boolean; status: number }> => {
    if (!detail) return { ok: false, status: 0 };
    setBusy(action);
    let ok = false;
    try {
      const res = await fetch("/api/admin/job-console", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ action, bookingId: detail.job.id, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Action failed");
        return { ok: false, status: res.status };
      }
      ok = true;
      toast.success(data.code ? `${success}: ${data.code}` : success);
      // A move inside the 24-hour window also pulls this job's $20 hold.
      if (data.fee?.ok) {
        toast.success(
          data.fee.alreadyCharged
            ? "Late-reschedule fee was already charged"
            : `$${Number(data.fee.amount || 20).toFixed(2)} late-reschedule fee captured`
        );
      } else if (data.fee && data.fee.ok === false) {
        toast.error(`Job moved, but the $20 fee was not captured: ${data.fee.error}`);
      }
      await open(detail.job.id);
      return { ok, status: res.status };
    } finally {
      setBusy(null);
    }
  };

  // A late change made straight through the API is stamped by the database but
  // no route charged it. Settling it is an explicit operator action, never a
  // side effect of opening the job.
  const collectLateFee = async () => {
    if (!detail) return;
    setBusy("late_fee");
    try {
      const res = await fetch("/api/admin/late-change-fees", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ bookingId: detail.job.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not collect the late-change fee");
        return;
      }
      if (data.collected) {
        toast.success("Late-change fee collected from the card on file");
      } else if (data.owed) {
        toast.error("The fee is owed but could not be collected. Check the card on file and consent.");
      } else {
        toast.message("No late-change fee is owed for this job");
      }
      await open(detail.job.id);
    } finally {
      setBusy(null);
    }
  };

  // Refunds and credits move real money, so both get an explicit confirmation
  // that names the amount and the job before the request is sent.
  const issueAdjustment = () => {
    if (!detail) return;
    const amount = Number(adjust.amount);
    if (!(amount > 0)) {
      toast.error("Enter an amount greater than zero");
      return;
    }

    const job = detail.job.id.slice(0, 8);
    const held = Number(detail.job.paid_amount || 0);
    const label = adjust.mode === "gift_card" ? "gift card" : "credit code";
    const tenderLabel =
      adjust.tender === "card"
        ? " to the card through Stripe"
        : adjust.tender === "cash"
          ? " as cash"
          : adjust.tender === "check"
            ? " by check"
            : adjust.tender === "other"
              ? " by other tender"
              : adjust.tender === "store_credit"
                ? " as store credit"
                : "";
    const message =
      adjust.mode === "refund"
        ? `Refund $${amount.toFixed(2)}${tenderLabel} on job ${job}? ${
            held > 0 ? `The job currently holds $${held.toFixed(2)}.` : "Nothing has been collected on this job."
          }`
        : `Issue a ${label} for $${amount.toFixed(2)} on job ${job}? The code is one-use and tied to this customer.`;

    if (!confirm(message)) return;

    if (adjust.mode === "refund") {
      // Reuse the same request id if this exact refund is retried after a
      // network error, so Stripe and the ledger never record it twice.
      const requestKey = `${detail.job.id}|${amount.toFixed(2)}|${adjust.tender}|${adjust.reason}`;
      if (!refundRequestRef.current || refundRequestRef.current.key !== requestKey) {
        refundRequestRef.current = { key: requestKey, id: crypto.randomUUID() };
      }
      const requestId = refundRequestRef.current.id;
      void act(
        "refund",
        { amount: adjust.amount, reason: adjust.reason, tender: adjust.tender, requestId },
        "Refund recorded"
      )
        .then((result) => {
          // A 409 means the refund is still processing: keep the request id so
          // the next click checks the same request. Any other answer is final,
          // so a later refund starts with a fresh request id.
          if (result.ok || result.status !== 409) refundRequestRef.current = null;
        })
        .catch(() => {
          // Network error: keep the request id so a retry is idempotent.
        });
    } else {
      void act("credit", { amount: adjust.amount, reason: adjust.reason, mode: adjust.mode }, "Code issued");
    }
  };

  const outstanding = detail
    ? Math.max(0, Number(detail.job.total_amount || 0) - Number(detail.job.paid_amount || 0))
    : 0;

  useEffect(() => {
    // Escape is the usual way out of a detail view; the button is the visible one.
    if (!detail) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail]);

  useEffect(() => {
    // keep the result row in sync after an action
    if (!detail) return;
    setResults((rows) =>
      rows.map((row) =>
        row.id === detail.job.id
          ? {
              ...row,
              status: detail.job.status,
              payment_status: detail.job.payment_status,
              paid_amount: detail.job.paid_amount,
            }
          : row
      )
    );
  }, [detail]);

  return (
    <div className="space-y-6">
      <div>
        <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
          <ClipboardList className="h-3.5 w-3.5" /> Operations
        </p>
        <h1 className="mt-1 text-3xl font-black uppercase italic tracking-tight">Job console</h1>
        <p className="text-sm text-foreground/50">
          Search by booking id, name, phone, email, number, address or vehicle. Payments, adjustments and reschedules are
          logged against the job.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
        className="flex gap-2"
      >
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/30" />
          <Input
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Booking id, customer, phone, email or vehicle"
            className="h-12 bg-white/5 pl-9 font-bold"
          />
        </div>
        <Button type="submit" disabled={searching} className="blue-gradient h-12 border-none px-6 text-xs font-black uppercase tracking-widest">
          {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : "Search"}
        </Button>
      </form>

      {detail ? (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-3">
            <Button variant="outline" onClick={() => setDetail(null)} className="h-9 border-white/20 bg-white/5 text-[10px] font-black uppercase tracking-widest text-white hover:bg-white/10 hover:text-white">
              <ArrowLeft className="mr-1.5 h-3.5 w-3.5" /> Back to results
            </Button>
            <Button
              variant="outline"
              onClick={() => setDetail(null)}
              aria-label="Close job"
              className="h-9 border-white/20 bg-white/5 text-[10px] font-black uppercase tracking-widest text-white hover:bg-white/10 hover:text-white"
            >
              <X className="mr-1.5 h-3.5 w-3.5" /> Close
            </Button>
          </div>

          <Card className="glass-card border-white/10">
            <CardContent className="space-y-4 p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-black uppercase tracking-tight">
                    {detail.job.customer_legal_name || "Guest customer"}
                  </h2>
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
                    Job {detail.job.id.slice(0, 8)} · {detail.job.customer_number || "no customer number"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full bg-primary/10 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-primary">
                    {detail.job.status}
                  </span>
                  <span className="rounded-full bg-white/5 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-foreground/60">
                    {detail.job.payment_status}
                  </span>
                  {detail.job.sale_channel && (
                    <span className="rounded-full bg-white/5 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-foreground/60">
                      {detail.job.sale_channel.replace(/_/g, " ")}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Contact</p>
                  <p className="flex items-center gap-2"><Mail className="h-3.5 w-3.5 text-primary" /> {detail.job.customer_email || "—"}</p>
                  <p className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-primary" /> {detail.job.customer_phone || "—"}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Vehicle & address</p>
                  <p className="flex items-center gap-2">
                    <Car className="h-3.5 w-3.5 text-primary" />
                    {[detail.job.vehicle_year, detail.job.vehicle_make, detail.job.vehicle_model].filter(Boolean).join(" ") || "—"}
                  </p>
                  <p className="text-foreground/60">{detail.job.service_address || "—"}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Schedule</p>
                  <p className="flex items-center gap-2">
                    <CalendarClock className="h-3.5 w-3.5 text-primary" />
                    {dateLabel(detail.job.booking_date)} · {detail.job.scheduled_time || "—"}
                  </p>
                  <p className="flex items-center gap-2 text-foreground/60">
                    <UserCog className="h-3.5 w-3.5 text-primary" /> Installer: {detail.job.technician_name || "unassigned"}
                  </p>
                  {(detail.job.start_time || detail.job.completion_time) && (
                    <p className="text-[10px] uppercase tracking-widest text-foreground/40">
                      Elapsed {detail.job.elapsed_time || "—"} · {detail.job.start_time ? "started" : "not started"} ·{" "}
                      {detail.job.completion_time ? "finished" : "open"}
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Money</p>
                  <p className="flex items-center gap-2"><Wallet className="h-3.5 w-3.5 text-primary" /> {money(detail.job.paid_amount)} of {money(detail.job.total_amount)}</p>
                  <p className="text-[10px] uppercase tracking-widest text-foreground/40">
                    Outstanding {money(Number(detail.job.total_amount || 0) - Number(detail.job.paid_amount || 0))}
                  </p>
                  {detail.job.metadata?.edit_price_change && (
                    <p className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
                      Customer edit priced this at {money(detail.job.metadata.edit_price_change.requestedTotal)} · paid{" "}
                      {money(detail.job.metadata.edit_price_change.paidTotal)} · difference{" "}
                      {money(detail.job.metadata.edit_price_change.difference)} outstanding
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Sale</p>
                  <p className="flex items-center gap-2"><Store className="h-3.5 w-3.5 text-primary" /> {detail.job.salesman || "no salesman recorded"}</p>
                  <p className="text-foreground/60">{detail.job.sale_reference || "no reference"}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Loyalty</p>
                  <p className="text-foreground/70">
                    {detail.loyalty.jobs} jobs · {money(detail.loyalty.lifetimeValue)} lifetime · {money(detail.loyalty.averageTicket)} avg
                  </p>
                  <p className="text-[10px] uppercase tracking-widest text-foreground/40">
                    First {dateLabel(detail.loyalty.firstVisit)} · last {dateLabel(detail.loyalty.lastVisit)} · {detail.loyalty.cancelled} cancelled
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* The customer's live view, opened from the office. Staff are the only
              ones who may see a seeded walkthrough's hand-placed drive, and this
              is where they do it. */}
          {detail.job.assigned_tech_id && <TechTracking bookingId={detail.job.id} />}

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="glass-card border-white/10">
              <CardContent className="space-y-3 p-6">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest"><Wallet className="h-4 w-4 text-primary" /> Apply a payment</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} placeholder="Amount" type="number" min="0" className="h-10 bg-white/5 font-bold" />
                  <select value={payment.method} onChange={(e) => setPayment({ ...payment, method: e.target.value })} className="h-10 rounded-md border border-white/10 bg-white/5 px-3 text-sm font-bold">
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="check">Check</option>
                    <option value="other">Other</option>
                    <option value="store_credit">Store credit</option>
                  </select>
                  {payment.method === "store_credit" && (
                    <Input value={payment.creditCode} onChange={(e) => setPayment({ ...payment, creditCode: e.target.value })} placeholder="Store credit code" className="h-10 bg-white/5 font-bold sm:col-span-2" />
                  )}
                  <Input value={payment.salesman} onChange={(e) => setPayment({ ...payment, salesman: e.target.value })} placeholder="Taken by / salesman" className="h-10 bg-white/5 font-bold" />
                  <Input value={payment.note} onChange={(e) => setPayment({ ...payment, note: e.target.value })} placeholder="Note" className="h-10 bg-white/5 font-bold" />
                </div>
                <Button
                  disabled={busy === "manual_payment"}
                  onClick={() => void act("manual_payment", payment, "Payment recorded")}
                  className="blue-gradient h-10 w-full border-none text-[10px] font-black uppercase tracking-widest"
                >
                  {busy === "manual_payment" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Record payment"}
                </Button>
              </CardContent>
            </Card>

            <SplitPaymentPanel
              bookingId={detail.job.id}
              outstanding={outstanding}
              onDone={() => void open(detail.job.id)}
            />

            <Card className="glass-card border-white/10">
              <CardContent className="space-y-3 p-6">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest"><RotateCcw className="h-4 w-4 text-primary" /> Refund or credit</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input value={adjust.amount} onChange={(e) => setAdjust({ ...adjust, amount: e.target.value })} placeholder="Amount" type="number" min="0" className="h-10 bg-white/5 font-bold" />
                  <select value={adjust.mode} onChange={(e) => setAdjust({ ...adjust, mode: e.target.value })} className="h-10 rounded-md border border-white/10 bg-white/5 px-3 text-sm font-bold">
                    <option value="refund">Refund</option>
                    <option value="credit">Credit code</option>
                    <option value="gift_card">Gift card code</option>
                  </select>
                  {adjust.mode === "refund" && (
                    <select
                      value={adjust.tender}
                      onChange={(e) => setAdjust({ ...adjust, tender: e.target.value })}
                      className="h-10 rounded-md border border-white/10 bg-white/5 px-3 text-sm font-bold"
                    >
                      <option value="auto">Refund original tender</option>
                      <option value="card">Refund card (Stripe)</option>
                      <option value="cash">Refund as cash</option>
                      <option value="check">Refund by check</option>
                      <option value="other">Refund by other tender</option>
                      <option value="store_credit">Refund as store credit</option>
                    </select>
                  )}
                  <Input value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} placeholder="Reason" className="h-10 bg-white/5 font-bold sm:col-span-2" />
                </div>
                <Button
                  disabled={busy === "refund" || busy === "credit"}
                  onClick={issueAdjustment}
                  className="h-10 w-full border border-white/10 bg-white/5 text-[10px] font-black uppercase tracking-widest"
                >
                  {busy === "refund" || busy === "credit" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : adjust.mode === "refund" ? (
                    "Issue refund"
                  ) : (
                    <>
                      <Gift className="mr-2 h-3.5 w-3.5" /> Issue code
                    </>
                  )}
                </Button>
                <p className="text-[9px] uppercase tracking-widest text-foreground/40">
                  Refunds are recorded before money moves. Card refunds go through Stripe and can't exceed what was captured; cash, check, other and store-credit refunds are capped by the amount taken by that tender. Store-credit refunds restore the credit used, or issue a new code tied to this customer.
                </p>
              </CardContent>
            </Card>

            <Card className="glass-card border-white/10">
              <CardContent className="space-y-3 p-6">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest"><CalendarClock className="h-4 w-4 text-primary" /> Reschedule</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input type="date" value={schedule.date} onChange={(e) => setSchedule({ ...schedule, date: e.target.value })} className="h-10 bg-white/5 font-bold" />
                  <Input value={schedule.time} onChange={(e) => setSchedule({ ...schedule, time: e.target.value })} placeholder="9-11" className="h-10 bg-white/5 font-bold" />
                </div>
                <Button
                  disabled={busy === "reschedule" || detail.job.scheduled_time === "No Installation"}
                  onClick={() => void act("reschedule", schedule, "Job rescheduled")}
                  className="h-10 w-full border border-white/10 bg-white/5 text-[10px] font-black uppercase tracking-widest disabled:opacity-40"
                >
                  {busy === "reschedule" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Move appointment"}
                </Button>
                {detail.job.scheduled_time === "No Installation" && (
                  <p className="text-[9px] uppercase tracking-widest text-amber-400/80">Product-only order — nothing to reschedule.</p>
                )}
              </CardContent>
            </Card>

            {detail.job.metadata?.late_reschedule_at && (
              <Card className="glass-card border-white/10">
                <CardContent className="space-y-3 p-6">
                  <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest"><Wallet className="h-4 w-4 text-primary" /> Late-change fee</h3>
                  <p className="text-xs text-foreground/60">
                    This appointment was moved inside 24 hours of its original time, so the $20 fee is owed.
                  </p>
                  {detail.job.metadata?.restocking_fee_payment_intent_id ? (
                    <p className="text-[10px] font-black uppercase tracking-widest text-primary">
                      Fee collected · {detail.job.metadata.restocking_fee_payment_intent_id}
                    </p>
                  ) : (
                    <Button
                      disabled={busy === "late_fee"}
                      onClick={() => void collectLateFee()}
                      className="h-10 w-full border border-white/10 bg-white/5 text-[10px] font-black uppercase tracking-widest"
                    >
                      {busy === "late_fee" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Collect $20 fee"}
                    </Button>
                  )}
                </CardContent>
              </Card>
            )}

            <Card className="glass-card border-white/10">
              <CardContent className="space-y-3 p-6">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest"><UserCog className="h-4 w-4 text-primary" /> Installer & sale details</h3>
                <select
                  defaultValue={detail.job.assigned_tech_id || ""}
                  onChange={(event) => {
                    if (event.target.value) void act("assign_technician", { technicianId: event.target.value }, "Installer assigned");
                  }}
                  className="h-10 w-full rounded-md border border-white/10 bg-white/5 px-3 text-sm font-bold"
                >
                  <option value="">Unassigned</option>
                  {detail.technicians.map((tech) => (
                    <option key={tech.id} value={tech.id}>{tech.full_name || tech.id}</option>
                  ))}
                </select>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input value={sale.salesman} onChange={(e) => setSale({ ...sale, salesman: e.target.value })} placeholder="Salesman" className="h-10 bg-white/5 font-bold" />
                  <select value={sale.channel} onChange={(e) => setSale({ ...sale, channel: e.target.value })} className="h-10 rounded-md border border-white/10 bg-white/5 px-3 text-sm font-bold">
                    <option value="in_store_cash">In-store cash</option>
                    <option value="in_store_card">In-store card</option>
                    <option value="online">Online</option>
                    <option value="phone">Phone</option>
                  </select>
                  <Input value={sale.reference} onChange={(e) => setSale({ ...sale, reference: e.target.value })} placeholder="Receipt / reference" className="h-10 bg-white/5 font-bold sm:col-span-2" />
                </div>
                <Button
                  disabled={busy === "sale_info"}
                  onClick={() => void act("sale_info", sale, "Sale details saved")}
                  className="h-10 w-full border border-white/10 bg-white/5 text-[10px] font-black uppercase tracking-widest"
                >
                  {busy === "sale_info" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save sale details"}
                </Button>
              </CardContent>
            </Card>
          </div>

          <Card className="glass-card border-white/10">
            <CardContent className="space-y-3 p-6">
              <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest"><ReceiptText className="h-4 w-4 text-primary" /> Payment ledger</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[9px] font-black uppercase tracking-widest text-foreground/40">
                    <tr><th className="py-2">When</th><th className="py-2">Type</th><th className="py-2">Method</th><th className="py-2">By</th><th className="py-2">Note</th><th className="py-2 text-right">Amount</th></tr>
                  </thead>
                  <tbody>
                    {detail.payments.map((row) => (
                      <tr key={row.id} className="border-t border-white/5">
                        <td className="py-2">{formatActivity(row.created_at)}</td>
                        <td className="py-2 uppercase">{row.payment_type || "full"}</td>
                        <td className="py-2 uppercase">{row.payment_method || "—"}</td>
                        <td className="py-2">
                          {row.performed_by_name || (row.performed_by ? row.performed_by.slice(0, 8) : "—")}
                        </td>
                        <td className="py-2 text-foreground/50">{row.notes || "—"}</td>
                        <td className={`py-2 text-right font-bold ${row.amount < 0 ? "text-amber-400" : "text-primary"}`}>{money(row.amount)}</td>
                      </tr>
                    ))}
                    {detail.payments.length === 0 && (
                      <tr><td colSpan={6} className="py-6 text-center uppercase tracking-widest text-foreground/30">No payments yet</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="glass-card border-white/10">
              <CardContent className="space-y-3 p-6">
                <h3 className="text-xs font-black uppercase tracking-widest">Previous jobs for this customer</h3>
                <p className="text-[9px] uppercase tracking-widest text-foreground/40">
                  Matches: {detail.identityMatches.byAccount} by account · {detail.identityMatches.byEmail} by email ·{" "}
                  {detail.identityMatches.byPhone} by shared phone
                </p>
                <div className="space-y-2">
                  {detail.history.map((job) => (
                    <button
                      key={job.id}
                      onClick={() => void open(job.id)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3 text-left hover:border-primary/30"
                    >
                      <span>
                        <span className="block text-[10px] font-black uppercase tracking-widest text-foreground/40">{dateLabel(job.booking_date)}</span>
                        <span className="block text-sm font-bold">{job.customer_legal_name || job.customer_email || "Guest"}</span>
                        <span className="block text-[10px] text-foreground/40">{job.install_type || "—"}</span>
                      </span>
                      <span className="text-right">
                        <span className="block text-sm font-black text-primary">{money(job.total_amount)}</span>
                        <span className="block text-[9px] uppercase tracking-widest text-foreground/40">{job.payment_status}</span>
                      </span>
                    </button>
                  ))}
                  {detail.history.length === 0 && <p className="text-xs text-foreground/40">No previous jobs.</p>}
                </div>
              </CardContent>
            </Card>

            <Card className="glass-card border-white/10">
              <CardContent className="space-y-3 p-6">
                <h3 className="text-xs font-black uppercase tracking-widest">Operator log</h3>
                <div className="space-y-3">
                  {detail.job.ops_log
                    .slice()
                    .reverse()
                    .map((entry, index) => (
                      <div key={`${entry.at}-${index}`} className="border-l border-primary/30 pl-3">
                        <p className="text-[10px] font-black uppercase tracking-widest text-primary">{entry.action}</p>
                        <p className="text-sm">{entry.detail}</p>
                        <p className="text-[9px] uppercase tracking-widest text-foreground/40">
                          {formatActivity(entry.at)} · {entry.by} ({entry.role})
                        </p>
                      </div>
                    ))}
                  {detail.job.ops_log.length === 0 && <p className="text-xs text-foreground/40">No operator actions logged.</p>}
                </div>
                {detail.job.technician_notes && (
                  <div className="rounded-xl border border-white/5 p-3">
                    <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Technician notes</p>
                    <p className="text-sm text-foreground/70">{detail.job.technician_notes}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : loadingDetail ? (
        <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>
      ) : (
        <Card className="glass-card overflow-hidden border-white/10">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/10 text-[9px] font-black uppercase tracking-widest text-foreground/40">
                <tr><th className="p-3">Customer</th><th className="p-3">When</th><th className="p-3">Status</th><th className="p-3">Paid</th><th className="p-3">Installer</th><th className="p-3" /></tr>
              </thead>
              <tbody>
                {results.map((row) => (
                  <tr key={row.id} className="border-b border-white/5 last:border-0">
                    <td className="p-3">
                      <p className="font-bold">{row.customer_legal_name || "Guest"}</p>
                      <p className="text-[10px] uppercase tracking-widest text-foreground/40">{row.customer_phone || row.customer_email || row.id.slice(0, 8)}</p>
                    </td>
                    <td className="p-3 text-xs">{dateLabel(row.booking_date)}<span className="block text-[10px] text-foreground/40">{row.scheduled_time || "—"}</span></td>
                    <td className="p-3 text-xs uppercase">{row.status}<span className="block text-[10px] text-foreground/40">{row.payment_status}</span></td>
                    <td className="p-3 text-xs font-bold">{money(row.paid_amount)} / {money(row.total_amount)}</td>
                    <td className="p-3 text-xs">{row.technician_name || "—"}</td>
                    <td className="p-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => void open(row.id)} className="border-white/10 text-[10px] font-black uppercase tracking-widest">Open</Button>
                    </td>
                  </tr>
                ))}
                {results.length === 0 && (
                  <tr><td colSpan={6} className="p-10 text-center text-[10px] uppercase tracking-widest text-foreground/30">Search to see jobs</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
