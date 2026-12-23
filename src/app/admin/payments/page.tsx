"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, AlertTriangle, Wallet, Scale, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

type Row = Record<string, any>;

const money = (value: unknown) => `$${Number(value || 0).toFixed(2)}`;

async function authHeader() {
  const { data: { session } } = await supabase.auth.getSession();
  return (session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) as Record<string, string>;
}

export default function AdminPaymentsPage() {
  const [data, setData] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/payments", { headers: await authHeader() });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Could not load payments");
        return;
      }
      setData(body);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: string, payload: Row, message: string) => {
    setBusy(action);
    try {
      const res = await fetch("/api/admin/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ action, ...payload }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Action failed");
        return;
      }
      toast.success(message);
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) {
    return <div className="flex justify-center py-16"><Loader2 className="h-7 w-7 animate-spin text-primary" /></div>;
  }

  const report = data?.report || {};
  const stripeReport = data?.stripeReport || {};
  const reconciliation = data?.reconciliation || { missingFromLedger: [] };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
            <Wallet className="h-3.5 w-3.5" /> Payments
          </p>
          <h1 className="mt-1 text-3xl font-black uppercase italic tracking-tight">Money control</h1>
          <p className="text-sm text-foreground/50">
            Refund review queue, disputes, Stripe reconciliation and ledger reports from one place.
          </p>
        </div>
        <Button variant="outline" onClick={() => void load()} disabled={loading} className="border-white/10 text-[10px] font-black uppercase tracking-widest">
          {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Refresh
        </Button>
      </div>

      {report.ledgerError && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-bold text-amber-300">
          Ledger report warning: {report.ledgerError}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="glass-card border-white/10"><CardContent className="p-4">
          <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Collected</p>
          <p className="mt-1 text-2xl font-black text-primary">{money(report.totalCollected)}</p>
        </CardContent></Card>
        <Card className="glass-card border-white/10"><CardContent className="p-4">
          <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Refunded</p>
          <p className="mt-1 text-2xl font-black text-amber-300">{money(report.totalRefunded)}</p>
        </CardContent></Card>
        <Card className="glass-card border-white/10"><CardContent className="p-4">
          <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Net</p>
          <p className="mt-1 text-2xl font-black">{money(report.net)}</p>
        </CardContent></Card>
        <Card className="glass-card border-white/10"><CardContent className="p-4">
          <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Store credit open</p>
          <p className="mt-1 text-2xl font-black text-primary">{money(report.storeCreditOutstanding)}</p>
        </CardContent></Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="glass-card border-white/10"><CardContent className="space-y-3 p-5">
          <h2 className="text-xs font-black uppercase tracking-widest">Tender totals</h2>
          <table className="w-full text-left text-xs">
            <thead className="text-[9px] uppercase tracking-widest text-foreground/40">
              <tr><th className="py-1">Tender</th><th className="py-1 text-right">In</th><th className="py-1 text-right">Out</th><th className="py-1 text-right">Net</th></tr>
            </thead>
            <tbody>
              {(report.byTender || []).map((row: Row) => (
                <tr key={row.tender} className="border-t border-white/5">
                  <td className="py-1.5 uppercase">{String(row.tender).replace(/_/g, " ")}</td>
                  <td className="py-1.5 text-right">{money(row.collected)}</td>
                  <td className="py-1.5 text-right text-amber-300">{money(row.refunded)}</td>
                  <td className="py-1.5 text-right font-bold">{money(row.net)}</td>
                </tr>
              ))}
              {(!report.byTender || report.byTender.length === 0) && (
                <tr><td colSpan={4} className="py-4 text-center text-foreground/30">No ledger rows</td></tr>
              )}
            </tbody>
          </table>
        </CardContent></Card>

        <Card className="glass-card border-white/10"><CardContent className="space-y-3 p-5">
          <h2 className="text-xs font-black uppercase tracking-widest">Stripe account</h2>
          {reconciliation.error ? (
            <p className="text-xs text-amber-300">{reconciliation.error}</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><p className="text-[9px] uppercase tracking-widest text-foreground/40">Available</p><p className="text-lg font-black">{money(stripeReport.available)}</p></div>
              <div><p className="text-[9px] uppercase tracking-widest text-foreground/40">Pending</p><p className="text-lg font-black">{money(stripeReport.pending)}</p></div>
              <div><p className="text-[9px] uppercase tracking-widest text-foreground/40">Recent fees</p><p className="font-bold">{money(stripeReport.recentFees)}</p></div>
              <div><p className="text-[9px] uppercase tracking-widest text-foreground/40">Recent refunds</p><p className="font-bold">{money(stripeReport.recentRefunds)}</p></div>
            </div>
          )}
          <div className="space-y-1 border-t border-white/5 pt-2">
            <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Recent payouts</p>
            {(stripeReport.payouts || []).map((payout: Row) => (
              <p key={payout.id} className="flex justify-between text-[11px]">
                <span>{payout.id} · {payout.status}</span><span className="font-bold">{money(payout.amount)}</span>
              </p>
            ))}
            {(!stripeReport.payouts || stripeReport.payouts.length === 0) && <p className="text-[11px] text-foreground/30">No payouts listed</p>}
          </div>
        </CardContent></Card>
      </div>

      <Card className="glass-card border-white/10"><CardContent className="space-y-3 p-5">
        <h2 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest">
          <Scale className="h-4 w-4 text-primary" /> Stripe reconciliation
        </h2>
        <p className="text-[10px] uppercase tracking-widest text-foreground/40">
          Succeeded Stripe PaymentIntents with no ledger row.
        </p>
        <div className="space-y-2">
          {(reconciliation.missingFromLedger || []).map((intent: Row) => (
            <div key={intent.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs">
              <div>
                <p className="font-black">{intent.id}</p>
                <p className="text-[10px] text-foreground/50">{intent.type} · {intent.email || "no email"} · {money(intent.amount)}</p>
              </div>
              <Button
                size="sm"
                onClick={() => void act("record_intent", { paymentIntentId: intent.id }, "Payment recorded for review")}
                disabled={busy === "record_intent"}
                className="blue-gradient border-none text-[9px] font-black uppercase tracking-widest"
              >
                Record for review
              </Button>
            </div>
          ))}
          {reconciliation.stripeChecked && (reconciliation.missingFromLedger || []).length === 0 && (
            <p className="text-xs text-emerald-300">Every recent succeeded Stripe payment has a ledger row.</p>
          )}
        </div>
      </CardContent></Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="glass-card border-white/10"><CardContent className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest">
            <AlertTriangle className="h-4 w-4 text-amber-300" /> Orders to review
          </h2>
          {(data?.reviewOrders || []).map((order: Row) => (
            <div key={order.id} className="rounded-xl border border-white/5 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold">{order.customer_legal_name || order.customer_email || "Guest"} · {order.id.slice(0, 8)}</p>
                <span className="font-black text-primary">{money(order.total_amount)}</span>
              </div>
              <p className="mt-1 text-[10px] uppercase tracking-widest text-foreground/40">
                {order.metadata?.review_reason || "Needs review"} · {order.metadata?.stripe_payment_id || "no intent"}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2 border-white/10 text-[9px] font-black uppercase tracking-widest"
                disabled={busy === "mark_reviewed"}
                onClick={() => void act("mark_reviewed", { bookingId: order.id }, "Order marked reviewed")}
              >
                Mark reviewed
              </Button>
            </div>
          ))}
          {(data?.reviewOrders || []).length === 0 && <p className="text-xs text-foreground/40">No orders need review.</p>}
        </CardContent></Card>

        <Card className="glass-card border-white/10"><CardContent className="space-y-3 p-5">
          <h2 className="text-xs font-black uppercase tracking-widest">Open disputes & holds</h2>
          {(data?.openDisputes || []).map((order: Row) => (
            <div key={order.id} className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-xs">
              <p className="font-bold">{order.customer_legal_name || order.customer_email || "Guest"} · {order.id.slice(0, 8)}</p>
              <p className="text-[10px] text-foreground/50">
                {order.metadata?.dispute_id} · {order.metadata?.dispute_status} · held {money(order.metadata?.dispute_amount)}
              </p>
            </div>
          ))}
          {(data?.openDisputes || []).length === 0 && <p className="text-xs text-foreground/40">No open disputes.</p>}
          {(data?.disputeHolds || []).length > 0 && (
            <div className="border-t border-white/5 pt-2">
              <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Dispute ledger rows</p>
              {((data?.disputeHolds || []) as Row[]).slice(0, 10).map((row) => (
                <p key={row.id} className="flex justify-between py-1 text-[11px]">
                  <span>{row.booking_id?.slice(0, 8)} · {row.notes}</span><span className="font-bold">{money(row.amount)}</span>
                </p>
              ))}
            </div>
          )}
        </CardContent></Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="glass-card border-white/10"><CardContent className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest">
            <ReceiptText className="h-4 w-4 text-primary" /> Store credit balances
          </h2>
          <table className="w-full text-left text-xs">
            <thead className="text-[9px] uppercase tracking-widest text-foreground/40">
              <tr><th className="py-1">Code</th><th className="py-1">Customer</th><th className="py-1">Status</th><th className="py-1 text-right">Left</th></tr>
            </thead>
            <tbody>
              {(data?.storeCredits || []).slice(0, 20).map((credit: Row) => (
                <tr key={credit.id} className="border-t border-white/5">
                  <td className="py-1.5 font-bold">{credit.code}</td>
                  <td className="py-1.5 text-foreground/60">{credit.email || credit.customer_id?.slice(0, 8) || "—"}</td>
                  <td className="py-1.5 uppercase">{credit.status}</td>
                  <td className="py-1.5 text-right font-bold">{money(credit.remaining_balance)}</td>
                </tr>
              ))}
              {(data?.storeCredits || []).length === 0 && (
                <tr><td colSpan={4} className="py-4 text-center text-foreground/30">No store credit records</td></tr>
              )}
            </tbody>
          </table>
        </CardContent></Card>

        <Card className="glass-card border-white/10"><CardContent className="space-y-3 p-5">
          <h2 className="text-xs font-black uppercase tracking-widest">Failed webhooks</h2>
          {(data?.failedWebhooks || []).map((event: Row) => (
            <div key={event.event_id} className="rounded-xl border border-white/5 p-3 text-xs">
              <p className="font-bold">{event.event_type}</p>
              <p className="text-[10px] text-foreground/50">{event.event_id} · {event.error || "no error text"}</p>
            </div>
          ))}
          {(data?.failedWebhooks || []).length === 0 && <p className="text-xs text-foreground/40">No failed webhook events recorded.</p>}
        </CardContent></Card>
      </div>
    </div>
  );
}
