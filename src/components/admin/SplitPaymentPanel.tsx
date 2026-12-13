"use client";

import { useState } from "react";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { Banknote, CreditCard, Loader2, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getStripe } from "@/lib/stripe-client";
import { supabase } from "@/lib/supabase";

const stripePromise = getStripe();

async function authHeader() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return (session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) as Record<string, string>;
}

const money = (value: number) => `$${Number(value || 0).toFixed(2)}`;

/**
 * Card form for the card part of an in-store split. The card itself is
 * confirmed straight by Stripe on this terminal; the console only records the
 * result against the job.
 */
function CardPartForm({
  bookingId,
  paymentIntentId,
  onRecorded,
  onCancel,
}: {
  bookingId: string;
  paymentIntentId: string;
  onRecorded: () => void;
  onCancel: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);
  const [charging, setCharging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!stripe || !elements || !ready) return;

    setCharging(true);
    setError(null);

    const { error: submitError, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
      confirmParams: { return_url: window.location.href },
    });

    if (submitError) {
      setError(submitError.message || "The card was not charged.");
      setCharging(false);
      return;
    }
    if (!paymentIntent || paymentIntent.status !== "succeeded") {
      setError(`The card payment is ${paymentIntent?.status || "not complete"}. Try the card again.`);
      setCharging(false);
      return;
    }

    // The card is charged; the ledger row is written server-side from the
    // Stripe intent, not from this browser.
    const res = await fetch("/api/admin/in-store/split-payment", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await authHeader()) },
      body: JSON.stringify({ action: "card_confirm", bookingId, paymentIntentId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "The card was charged but the ledger was not updated. Record it as a manual card payment.");
      setCharging(false);
      return;
    }

    toast.success(`Card part recorded · ${money(data.amount)}`);
    setCharging(false);
    onRecorded();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
        <PaymentElement onReady={() => setReady(true)} options={{ layout: "tabs" }} />
      </div>

      {error && (
        <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-xs font-bold text-red-300">{error}</p>
      )}

      <div className="flex gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={charging}
          className="h-11 flex-1 border-white/10 text-[10px] font-black uppercase tracking-widest"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!stripe || !ready || charging}
          className="blue-gradient h-11 flex-1 border-none text-[10px] font-black uppercase tracking-widest"
        >
          {charging || !ready ? <Loader2 className="h-4 w-4 animate-spin" /> : "Charge card"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Counter-only split payment.
 *
 * The salesperson takes part of the balance on a card and the rest in cash. Each
 * part becomes its own ledger row, so the job balance and the refund tools treat
 * the card money and the cash money separately.
 */
export function SplitPaymentPanel({
  bookingId,
  outstanding,
  onDone,
}: {
  bookingId: string;
  outstanding: number;
  onDone: () => void;
}) {
  const [cardAmount, setCardAmount] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [salesman, setSalesman] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"card" | "cash" | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null);

  const startCardPart = async () => {
    const amount = Number(cardAmount);
    if (!(amount > 0)) {
      toast.error("Enter the amount to take on the card");
      return;
    }

    setBusy("card");
    try {
      const res = await fetch("/api/admin/in-store/split-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ action: "card_intent", bookingId, amount, salesman, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not start the card payment");
        return;
      }
      setClientSecret(data.clientSecret);
      setPaymentIntentId(data.paymentIntentId);
    } finally {
      setBusy(null);
    }
  };

  const recordCashPart = async () => {
    const amount = Number(cashAmount);
    if (!(amount > 0)) {
      toast.error("Enter the amount taken in cash");
      return;
    }

    setBusy("cash");
    try {
      const res = await fetch("/api/admin/in-store/split-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeader()) },
        body: JSON.stringify({ action: "cash", bookingId, amount, salesman, note }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not record the cash payment");
        return;
      }
      toast.success(`Cash part recorded · ${money(amount)}`);
      setCashAmount("");
      onDone();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="glass-card border-white/10">
      <CardContent className="space-y-3 p-6">
        <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest">
          <ShoppingBag className="h-4 w-4 text-primary" /> In-store split payment
        </h3>
        <p className="text-[10px] uppercase tracking-widest text-foreground/40">
          Counter only · {money(outstanding)} outstanding · card and cash are separate ledger rows
        </p>

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-[9px] font-black uppercase tracking-widest text-foreground/40">On card</label>
            <Input
              value={cardAmount}
              onChange={(event) => setCardAmount(event.target.value)}
              placeholder="0.00"
              type="number"
              min="0"
              className="h-10 bg-white/5 font-bold"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[9px] font-black uppercase tracking-widest text-foreground/40">In cash</label>
            <Input
              value={cashAmount}
              onChange={(event) => setCashAmount(event.target.value)}
              placeholder="0.00"
              type="number"
              min="0"
              className="h-10 bg-white/5 font-bold"
            />
          </div>
          <Input
            value={salesman}
            onChange={(event) => setSalesman(event.target.value)}
            placeholder="Taken by / salesman"
            className="h-10 bg-white/5 font-bold"
          />
          <Input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Note"
            className="h-10 bg-white/5 font-bold"
          />
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            disabled={busy !== null}
            onClick={() => void startCardPart()}
            className="blue-gradient h-10 w-full border-none text-[10px] font-black uppercase tracking-widest"
          >
            {busy === "card" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <CreditCard className="mr-2 h-3.5 w-3.5" /> Take card part
              </>
            )}
          </Button>
          <Button
            disabled={busy !== null}
            onClick={() => void recordCashPart()}
            className="h-10 w-full border border-white/10 bg-white/5 text-[10px] font-black uppercase tracking-widest"
          >
            {busy === "cash" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <Banknote className="mr-2 h-3.5 w-3.5" /> Record cash part
              </>
            )}
          </Button>
        </div>

        <p className="text-[9px] uppercase tracking-widest text-foreground/40">
          Staff only. There is no customer-facing page for this flow, so a split sale cannot be started online.
        </p>
      </CardContent>

      <Dialog open={Boolean(clientSecret)} onOpenChange={(next) => !next && setClientSecret(null)}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-lg rounded-3xl border-white/10 bg-card p-0">
          <DialogHeader className="border-b border-white/10 px-6 py-5">
            <DialogTitle className="text-lg font-black uppercase tracking-tight">Card part</DialogTitle>
          </DialogHeader>
          <div className="px-6 py-6">
            {clientSecret && paymentIntentId ? (
              <Elements
                stripe={stripePromise}
                options={{
                  clientSecret,
                  appearance: {
                    theme: "night",
                    variables: {
                      colorPrimary: "#1a9999",
                      colorBackground: "#1a1a1a",
                      colorText: "#ffffff",
                      borderRadius: "12px",
                    },
                  },
                }}
              >
                <CardPartForm
                  bookingId={bookingId}
                  paymentIntentId={paymentIntentId}
                  onRecorded={() => {
                    setClientSecret(null);
                    setPaymentIntentId(null);
                    setCardAmount("");
                    onDone();
                  }}
                  onCancel={() => {
                    // Closing before the charge leaves the intent unused; the
                    // card has not been taken, so nothing is written.
                    setClientSecret(null);
                    setPaymentIntentId(null);
                  }}
                />
              </Elements>
            ) : (
              <div className="flex items-center gap-3 py-10 text-sm text-foreground/50">
                <Loader2 className="h-4 w-4 animate-spin" /> Preparing a secure card form…
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
