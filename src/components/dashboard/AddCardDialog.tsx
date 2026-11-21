"use client";

import { useState } from "react";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getStripe } from "@/lib/stripe-client";

const stripePromise = getStripe();

function SetupForm({
  onConfirmed,
  onCancel,
}: {
  onConfirmed: (paymentMethodId: string | null) => void;
  onCancel: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!stripe || !elements || !ready) return;

    setSaving(true);
    setError(null);

    const result = await stripe.confirmSetup({
      elements,
      confirmParams: { return_url: window.location.href },
      redirect: "if_required",
    });

    if (result.error) {
      setError(result.error.message || "That card could not be saved.");
      setSaving(false);
      return;
    }

    const method = result.setupIntent?.payment_method;
    onConfirmed(typeof method === "string" ? method : method?.id ?? null);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
        <PaymentElement onReady={() => setReady(true)} options={{ layout: "tabs" }} />
      </div>

      <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
        <ShieldCheck className="h-3.5 w-3.5 text-primary" />
        Card details go straight to Stripe — nothing is stored on our servers.
      </p>

      {error && (
        <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-xs font-bold text-red-300">
          {error}
        </p>
      )}

      <div className="flex gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={saving}
          className="h-12 flex-1 rounded-xl border-white/10 font-bold"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!stripe || !ready || saving}
          className="blue-gradient h-12 flex-1 rounded-xl font-black text-white"
        >
          {saving || !ready ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save card"}
        </Button>
      </div>
    </form>
  );
}

export function AddCardDialog({
  open,
  clientSecret,
  onClose,
  onConfirmed,
}: {
  open: boolean;
  clientSecret: string | null;
  onClose: () => void;
  onConfirmed: (paymentMethodId: string | null) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-lg rounded-3xl border-white/10 bg-card p-0">
        <DialogHeader className="border-b border-white/10 px-6 py-5">
          <DialogTitle className="text-lg font-black uppercase tracking-tight">
            Add a payment method
          </DialogTitle>
        </DialogHeader>

        <div className="px-6 py-6">
          {clientSecret ? (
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
              <SetupForm onConfirmed={onConfirmed} onCancel={onClose} />
            </Elements>
          ) : (
            <div className="flex items-center gap-3 py-10 text-sm text-foreground/50">
              <Loader2 className="h-4 w-4 animate-spin" /> Preparing a secure form…
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
