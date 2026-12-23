"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { supabase } from "@/lib/supabase";
import { getStripe } from "@/lib/stripe-client";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  CheckCircle,
  CreditCard,
  Loader2,
  Lock,
  ShieldCheck,
} from "lucide-react";

const stripePromise = getStripe();

type DigitalProduct = {
  id: string;
  name: string;
  description: string | null;
  price: number;
  category: string | null;
  is_digital?: boolean;
  active?: boolean;
};

function DigitalPaymentForm({
  amount,
  onSuccess,
}: {
  amount: number;
  onSuccess: (paymentIntentId: string) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [agreed, setAgreed] = useState(false);
  const [ready, setReady] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!stripe || !elements || !agreed || !ready || processing) return;

    setProcessing(true);
    setErrorMessage(null);

    const { error, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
      confirmParams: { return_url: window.location.href },
    });

    if (error) {
      setErrorMessage(error.message || "Payment failed");
      setProcessing(false);
      return;
    }
    if (paymentIntent && paymentIntent.status === "succeeded") {
      onSuccess(paymentIntent.id);
      return;
    }
    setErrorMessage("Payment could not be completed. Please try again.");
    setProcessing(false);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="max-h-[400px] overflow-y-auto rounded-xl border border-foreground/10 bg-foreground/5 p-4">
        <PaymentElement
          onReady={() => setReady(true)}
          options={{ layout: "tabs" }}
        />
      </div>

      {errorMessage && (
        <p className="rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-400">
          {errorMessage}
        </p>
      )}

      <label className="flex items-start gap-3 text-xs text-foreground/60">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(event) => setAgreed(event.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-foreground/20"
        />
        <span>
          I agree to the{" "}
          <Link href="/terms" className="font-bold text-primary underline">
            Terms of Service
          </Link>
          .
        </span>
      </label>

      <Button
        type="submit"
        disabled={!stripe || !elements || !ready || !agreed || processing}
        className="blue-gradient flex h-16 w-full flex-col items-center justify-center gap-1 rounded-xl text-lg font-black text-white shadow-xl shadow-primary/20"
      >
        {processing ? (
          <>
            <Loader2 className="h-6 w-6 animate-spin" />
            <span className="text-[10px] font-bold uppercase tracking-widest opacity-70">
              Processing...
            </span>
          </>
        ) : !ready ? (
          <>
            <Loader2 className="h-6 w-6 animate-spin" />
            <span className="text-[10px] font-bold uppercase tracking-widest opacity-70">
              Loading Payment...
            </span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-2">
              <Lock className="h-4 w-4" /> Pay ${amount.toFixed(2)}
            </span>
            <span className="text-[10px] font-bold uppercase tracking-widest opacity-70">
              Secure Payment
            </span>
          </>
        )}
      </Button>
    </form>
  );
}

export default function DigitalCheckoutPage() {
  const params = useParams<{ productId: string }>();
  const rawProductId = params?.productId;
  const productId = Array.isArray(rawProductId) ? rawProductId[0] : rawProductId;

  const [product, setProduct] = useState<DigitalProduct | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [amount, setAmount] = useState(0);
  const [paidIntentId, setPaidIntentId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    (async () => {
      if (!productId) {
        setLoadError("Product not found.");
        setLoading(false);
        return;
      }

      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("id", productId)
        .maybeSingle();

      if (!active) return;

      if (error || !data) {
        setLoadError("Product not found.");
        setLoading(false);
        return;
      }
      if (!data.is_digital) {
        setLoadError("This is not a digital product.");
        setLoading(false);
        return;
      }
      if (!data.active) {
        setLoadError("This product is not available right now.");
        setLoading(false);
        return;
      }

      setProduct(data as DigitalProduct);
      setAmount(Number(data.price) || 0);
      setLoading(false);
    })();

    return () => {
      active = false;
    };
  }, [productId]);

  const confirmDigitalOrder = async (paymentIntentId: string) => {
    try {
      await fetch("/api/digital-payment/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentIntentId }),
      });
    } catch {
      // The Stripe webhook records the same order as a backstop.
    }
    setPaidIntentId(paymentIntentId);
  };

  const startPayment = async () => {
    if (!product || starting) return;
    setStarting(true);
    setStartError(null);

    try {
      const response = await fetch("/api/digital-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: product.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.clientSecret) {
        throw new Error(data.error || "Could not start the payment.");
      }
      setAmount(Number(data.amount) || Number(product.price) || 0);
      setClientSecret(data.clientSecret);
    } catch (error) {
      setStartError(
        error instanceof Error ? error.message : "Could not start the payment."
      );
    } finally {
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <main className="container mx-auto flex min-h-[60vh] max-w-2xl items-center justify-center px-4">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </main>
    );
  }

  if (loadError || !product) {
    return (
      <main className="container mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="mb-3 text-3xl font-black uppercase tracking-tight">
          Digital product
        </h1>
        <p className="mb-8 text-foreground/60">{loadError || "Product not found."}</p>
        <Link href="/products">
          <Button variant="outline" className="rounded-xl font-bold">
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to products
          </Button>
        </Link>
      </main>
    );
  }

  if (paidIntentId) {
    return (
      <main className="container mx-auto max-w-2xl px-4 py-16">
        <div className="glass-card rounded-3xl border border-foreground/10 p-8 text-center">
          <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 shadow-2xl shadow-emerald-500/30">
            <CheckCircle className="h-10 w-10 text-white" />
          </div>
          <h1 className="mb-3 text-3xl font-black uppercase tracking-tight">
            Payment successful
          </h1>
          <p className="mb-2 text-foreground/60">
            {product.name} — ${amount.toFixed(2)}
          </p>
          <p className="mb-8 break-all text-xs text-foreground/40">
            Payment intent: {paidIntentId}
          </p>
          <Link href="/products">
            <Button className="blue-gradient rounded-xl font-bold text-white">
              Back to products
            </Button>
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      <Link
        href="/products"
        className="mb-6 inline-flex items-center gap-2 text-xs font-black uppercase tracking-widest text-foreground/50 hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4" /> Back to products
      </Link>

      <div className="glass-card rounded-3xl border border-foreground/10 p-6 sm:p-8">
        <p className="mb-2 text-[10px] font-black uppercase tracking-[0.2em] text-primary">
          Digital product
        </p>
        <h1 className="mb-2 text-3xl font-black uppercase tracking-tight">
          {product.name}
        </h1>
        {product.description && (
          <p className="mb-6 text-sm leading-relaxed text-foreground/60">
            {product.description}
          </p>
        )}

        <div className="mb-8 flex items-center justify-between rounded-2xl border border-foreground/10 bg-foreground/5 p-5">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
              Total due today
            </p>
            <p className="mt-1 text-3xl font-black text-primary">
              ${amount.toFixed(2)}
            </p>
          </div>
          <div className="text-right text-[10px] font-bold uppercase tracking-widest text-foreground/40">
            <p className="flex items-center justify-end gap-1">
              <ShieldCheck className="h-4 w-4 text-primary" /> Instant delivery
            </p>
            <p className="mt-1">No shipping</p>
          </div>
        </div>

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
            <DigitalPaymentForm
              amount={amount}
              onSuccess={(paymentIntentId) => void confirmDigitalOrder(paymentIntentId)}
            />
          </Elements>
        ) : (
          <div className="space-y-4">
            {startError && (
              <p className="rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-400">
                {startError}
              </p>
            )}
            <Button
              onClick={startPayment}
              disabled={starting}
              className="blue-gradient h-14 w-full rounded-xl text-base font-black uppercase tracking-widest text-white shadow-xl shadow-primary/20"
            >
              {starting ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <>
                  <CreditCard className="mr-2 h-5 w-5" /> Pay ${amount.toFixed(2)}
                </>
              )}
            </Button>
            <p className="text-center text-[10px] font-bold uppercase tracking-widest text-foreground/40">
              Secure card payment. This order has no shipping or installation.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
