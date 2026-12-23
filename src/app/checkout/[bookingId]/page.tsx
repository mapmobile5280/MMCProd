"use client";

import { sound } from "@/lib/sound/engine";

import { useCallback, useEffect, useState, use } from "react";
import { getStripe } from "@/lib/stripe-client";
import { supabase } from "@/lib/supabase";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { CheckCircle2, XCircle, Shield, Loader2, CreditCard, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SplitPaymentProgress } from "@/components/SplitPaymentProgress";
import Link from "next/link";

const stripePromise = getStripe();

/** The signed booking link token, when this page was opened from an email. */
function bookingTokenFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("token");
}

type BookingSummary = {
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  serviceName: string;
};

type PaymentResult = {
  paidAmount: number;
  remainingAmount: number;
  isFullyPaid: boolean;
  refundedAmount?: number;
};

interface CheckoutFormProps {
  bookingId: string;
  amount: number;
  serviceName: string;
  agreedToTOS: boolean;
  setAgreedToTOS: (agreed: boolean) => void;
  onRecorded: (result: PaymentResult) => void;
  /** e.g. "Card 2 of 3" while a payment is split across several cards. */
  cardProgress?: string;
}

function CheckoutForm({ bookingId, amount, serviceName, agreedToTOS, setAgreedToTOS, onRecorded, cardProgress }: CheckoutFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elementsReady, setElementsReady] = useState(false);

  const getErrorMessage = (err: { type: string; code?: string; decline_code?: string; message?: string }) => {
    if (err.type === 'card_error' || err.type === 'validation_error') {
      if (err.decline_code === 'insufficient_funds') {
        return 'Your payment method has insufficient funds. Please try a different payment method.';
      }
      if (err.decline_code === 'generic_decline' || err.code === 'payment_intent_authentication_failure') {
        return 'Your payment was declined. This may happen if the payment was not authorized in your app (e.g., Cash App). Please check your payment app and try again.';
      }
      if (err.code === 'payment_method_not_available') {
        return 'This payment method is not available. Please try a different payment method.';
      }
      return err.message || 'Your payment was declined. Please try a different payment method.';
    }
    return err.message || 'An unexpected error occurred. Please try again.';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!stripe || !elements || !agreedToTOS || !elementsReady) return;

    setProcessing(true);
    setError(null);

    const { error: submitError, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
      // Redirect-based methods (bank apps, wallets) need a way back.
      confirmParams: { return_url: window.location.href },
    });

    if (submitError) {
      const errorMessage = getErrorMessage(submitError as { type: string; code?: string; decline_code?: string; message?: string });
      setError(errorMessage);
      setProcessing(false);
      return;
    }

    if (paymentIntent) {
      if (paymentIntent.status === "succeeded") {
        const res = await fetch("/api/confirm-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentIntentId: paymentIntent.id, bookingId }),
        });

        const data = await res.json().catch(() => ({}));

        if (res.ok) {
          sound.play("paymentSuccess");
          onRecorded({
            paidAmount: Number(data.paidAmount ?? amount),
            remainingAmount: Number(data.remainingAmount ?? 0),
            isFullyPaid: Boolean(data.isFullyPaid),
            refundedAmount: Number(data.refundedAmount ?? 0),
          });
        } else {
          sound.play("paymentError");
          setError(data.error || "Payment succeeded but failed to update booking. Please contact support.");
        }
      } else if (paymentIntent.status === "requires_action") {
        sound.play("notify");
        setError("Additional verification required. Please complete authentication in your payment app (e.g., Cash App) and try again.");
      } else if (paymentIntent.status === "requires_payment_method") {
        sound.play("paymentError");
        setError("Payment failed. Please try a different payment method.");
      } else {
        sound.play("paymentError");
        setError(`Payment status: ${paymentIntent.status}. Please try again or contact support.`);
      }
    }

    setProcessing(false);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="space-y-4">
        <div className="flex items-center justify-between pb-4 border-b border-white/10">
          <div>
            <h3 className="font-black uppercase tracking-tight text-lg">{serviceName}</h3>
            <p className="text-sm text-foreground/60">Mobile Audio Installation</p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-black text-primary italic">${amount.toFixed(2)}</p>
            {cardProgress && (
              <p className="text-[9px] font-black uppercase tracking-widest text-foreground/50 mt-1">{cardProgress}</p>
            )}
          </div>
        </div>
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
          <p className="text-[10px] text-amber-200/80 font-bold uppercase tracking-wider">
            <span className="text-amber-400 mr-2">Local Service:</span>
            Installation performed at your location. In-stock items included. Special orders may vary.
          </p>
        </div>
      </div>

      <div className="bg-white/5 rounded-2xl p-4 border border-white/10 max-h-[400px] overflow-y-auto">
        <PaymentElement
          onReady={() => setElementsReady(true)}
          options={{
            layout: "tabs",
          }}
        />
      </div>

      {error && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400">
          <XCircle className="h-5 w-5 flex-shrink-0" />
          <p className="text-sm">{error}</p>
        </div>
      )}

      <div className="p-4 rounded-xl bg-white/5 border border-white/10">
        <div className="flex items-center gap-3">
          <input
            type="checkbox"
            id="tos"
            checked={agreedToTOS}
            onChange={(e) => setAgreedToTOS(e.target.checked)}
            className="h-4 w-4 rounded border-white/10 bg-white/5 text-primary focus:ring-primary"
          />
          <label htmlFor="tos" className="text-[10px] font-black uppercase tracking-widest text-foreground/60 cursor-pointer">
            I have read and agree to the <Link href="/terms" className="text-primary hover:underline">Terms of Service</Link> and <Link href="/privacy" className="text-primary hover:underline">Privacy Policy</Link>
          </label>
        </div>
      </div>

      {!agreedToTOS && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400">
          <Shield className="h-5 w-5 flex-shrink-0" />
          <p className="text-sm">Please read and accept the Terms of Service to proceed with payment.</p>
        </div>
      )}

      <Button
        type="submit"
        disabled={!stripe || !elements || processing || !agreedToTOS || !elementsReady}
        className="w-full h-14 blue-gradient text-white border-none text-lg font-black uppercase tracking-widest shadow-xl shadow-primary/20"
      >
        {processing ? (
          <>
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            Processing...
          </>
        ) : !elementsReady ? (
          <>
            <Loader2 className="mr-2 h-5 w-5 animate-spin" />
            Loading Payment...
          </>
        ) : (
          <>
            <CreditCard className="mr-2 h-5 w-5" />
            Pay ${amount.toFixed(2)}
          </>
        )}
      </Button>

      <div className="flex items-center justify-center gap-2 text-xs text-foreground/40">
        <Shield className="h-4 w-4" />
        <span>Secured by Stripe. Your payment info is never stored.</span>
      </div>
    </form>
  );
}

export default function CheckoutPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = use(params);
  const [summary, setSummary] = useState<BookingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [serviceName, setServiceName] = useState<string>("");
  const [amountInput, setAmountInput] = useState<string>("");
  const [creditCode, setCreditCode] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [agreedToTOS, setAgreedToTOS] = useState(false);
  const [receipt, setReceipt] = useState<PaymentResult | null>(null);
  // Paying one amount across several cards: each card is its own Stripe charge.
  const [splitAcrossCards, setSplitAcrossCards] = useState(false);
  const [cardInputs, setCardInputs] = useState<string[]>(["", ""]);
  const [splitLegs, setSplitLegs] = useState<number[]>([]);
  const [splitIndex, setSplitIndex] = useState(0);
  const [splitPaidCents, setSplitPaidCents] = useState(0);
  // Index of the card that could not be charged, kept so it can be retried.
  const [splitResumeIndex, setSplitResumeIndex] = useState<number | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  // Guests get the post-purchase account offer; signed-in customers do not.
  useEffect(() => {
    let active = true;
    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (active) setSignedIn(Boolean(data.user));
      })
      .catch(() => {
        if (active) setSignedIn(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadSummary = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const authHeaders: Record<string, string> = session?.access_token
      ? { Authorization: `Bearer ${session.access_token}` }
      : {};
    const token = bookingTokenFromUrl();
    const summaryUrl = `/api/split-payment?bookingId=${encodeURIComponent(bookingId)}${
      token ? `&token=${encodeURIComponent(token)}` : ""
    }`;
    const res = await fetch(summaryUrl, {
      headers: authHeaders,
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(data.error || "Failed to load this booking");
    }

    const next: BookingSummary = {
      totalAmount: Number(data.booking?.totalAmount ?? 0),
      paidAmount: Number(data.booking?.paidAmount ?? 0),
      remainingAmount: Number(data.booking?.remainingAmount ?? 0),
      serviceName: data.booking?.serviceName || "Mobile Installation Service",
    };

    setSummary(next);
    setServiceName(next.serviceName);
    setAmountInput(next.remainingAmount.toFixed(2));
    return next;
  }, [bookingId]);

  useEffect(() => {
    let active = true;
    loadSummary()
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load this booking");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadSummary]);

  /** Create the Stripe payment for one card (or the whole amount). */
  const startLeg = async (amountCents: number, useFullBalanceCheckout: boolean, legIndex?: number) => {
    if (!summary) return;
    setCreating(true);
    setError(null);
    if (legIndex !== undefined) setSplitResumeIndex(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const authHeaders: Record<string, string> = session?.access_token
        ? { Authorization: `Bearer ${session.access_token}` }
        : {};
      const token = bookingTokenFromUrl();
      const res = await fetch(
        useFullBalanceCheckout ? "/api/create-payment-intent" : "/api/split-payment",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders },
          body: JSON.stringify(
            useFullBalanceCheckout
              ? {
                  bookingId,
                  ...(creditCode.trim() ? { promoCode: creditCode.trim() } : {}),
                  ...(token ? { token } : {}),
                }
              : {
                  bookingId,
                  amount: amountCents / 100,
                  paymentNumber: legIndex !== undefined ? legIndex + 1 : 1,
                  ...(!splitAcrossCards && creditCode.trim() ? { promoCode: creditCode.trim() } : {}),
                  ...(token ? { token } : {}),
                }
          ),
        }
      );

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data.error || "Failed to start the payment");
      }

      if (data.paidByCredit) {
        const next = await loadSummary().catch(() => null);
        setReceipt({
          paidAmount: Number(data.paidAmount ?? next?.paidAmount ?? 0),
          remainingAmount: Number(data.remainingAmount ?? next?.remainingAmount ?? 0),
          isFullyPaid: Boolean(data.isFullyPaid ?? (Number(data.remainingAmount ?? next?.remainingAmount ?? 0) <= 0.004)),
        });
        setCreditCode("");
        return;
      }
      setPayAmount(Number(data.amount ?? amountCents / 100));
      setServiceName(data.serviceName || summary.serviceName);
      setClientSecret(data.clientSecret);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to start the payment");
      // Remember which card failed so the split can be picked up again.
      setSplitResumeIndex(legIndex ?? null);
    } finally {
      setCreating(false);
    }
  };

  const startPayment = async () => {
    if (!summary) return;

    const amountCents = Math.round(Number(amountInput) * 100);
    const remainingCents = Math.round(summary.remainingAmount * 100);

    if (!Number.isFinite(amountCents) || amountCents < 50) {
      setError("Enter at least $0.50 to pay now.");
      return;
    }

    if (amountCents > remainingCents) {
      setError(`Enter no more than the remaining balance of $${summary.remainingAmount.toFixed(2)}.`);
      return;
    }

    if (splitAcrossCards) {
      const legs = cardInputs.map((value) => Math.round(Number(value) * 100));
      if (legs.length < 2 || legs.some((cents) => !Number.isFinite(cents) || cents < 50)) {
        setError("Split across at least two cards, with $0.50 or more on each.");
        return;
      }
      const legsTotal = legs.reduce((sum, cents) => sum + cents, 0);
      if (legsTotal !== amountCents) {
        setError(
          `The card amounts add up to $${(legsTotal / 100).toFixed(2)}; they must total $${(amountCents / 100).toFixed(2)}.`
        );
        return;
      }
      setError(null);
      setSplitLegs(legs);
      setSplitIndex(0);
      setSplitPaidCents(0);
      setSplitResumeIndex(null);
      await startLeg(legs[0], false, 0);
      return;
    }

    setSplitLegs([]);
    setSplitIndex(0);
    await startLeg(amountCents, amountCents === remainingCents);
  };

  const handleRecorded = async (result: PaymentResult) => {
    setClientSecret(null);
    setAgreedToTOS(false);

    // More cards left in a split payment: charge the next one right away.
    if (splitLegs.length > 1 && splitIndex < splitLegs.length - 1) {
      const next = splitIndex + 1;
      setSplitPaidCents(previous => previous + splitLegs[splitIndex]);
      setSplitIndex(next);
      await startLeg(splitLegs[next], false, next);
      return;
    }

    setSplitLegs([]);
    setSplitIndex(0);
    setSplitPaidCents(0);
    setSplitResumeIndex(null);
    setReceipt(result);
    if (!result.isFullyPaid) {
      // Refresh the balance in the background for the "pay the rest" action.
      await loadSummary().catch(() => {});
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <div className="text-center space-y-4">
          <Loader2 className="h-10 w-10 animate-spin text-accent mx-auto" />
          <p className="text-foreground/60">Preparing checkout...</p>
        </div>
      </div>
    );
  }

  if (error && !summary) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Card className="max-w-md w-full bg-white/5 border-white/10">
          <CardContent className="pt-6 text-center space-y-4">
            <div className="mx-auto w-16 h-16 rounded-full bg-red-500/20 flex items-center justify-center">
              <XCircle className="h-8 w-8 text-red-500" />
            </div>
            <h2 className="text-xl font-bold">Payment Error</h2>
            <p className="text-foreground/60">{error}</p>
            <Button asChild variant="outline" className="border-white/10">
              <Link href="/dashboard">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back to Dashboard
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const remaining = summary?.remainingAmount ?? 0;
  const enteredCents = Math.round(Number(amountInput) * 100);
  const enteredAmount = Number.isFinite(enteredCents) && enteredCents > 0 ? enteredCents / 100 : 0;

  return (
    <div className="min-h-screen py-12 px-4">
      <div className="max-w-lg mx-auto">
        <div className="mb-8">
          <Link href="/dashboard" className="inline-flex items-center text-sm text-foreground/60 hover:text-foreground transition-colors">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Dashboard
          </Link>
        </div>

        <Card className="bg-white/5 border-white/10 backdrop-blur-md">
          <CardHeader className="text-center pb-2">
            <div className="mx-auto w-14 h-14 rounded-full blue-gradient flex items-center justify-center mb-4 shadow-lg shadow-primary/20">
              <CreditCard className="h-7 w-7 text-white" />
            </div>
            <CardTitle className="text-2xl font-black uppercase tracking-tight italic">
              {receipt ? (receipt.isFullyPaid ? "Paid in Full" : "Payment Received") : "Complete Payment"}
            </CardTitle>
            <p className="text-foreground/60 text-sm mt-1">
              {receipt
                ? receipt.isFullyPaid
                  ? "Your booking is confirmed."
                  : "The booking stays pending until the balance is settled."
                : "Pay the full balance or split it into several payments"}
            </p>
          </CardHeader>
          <CardContent>
            {receipt ? (
              <div className="text-center space-y-6 py-6">
                <div className={`mx-auto w-20 h-20 rounded-full flex items-center justify-center ${receipt.isFullyPaid ? "bg-green-500/20" : "bg-primary/20"}`}>
                  <CheckCircle2 className={`h-10 w-10 ${receipt.isFullyPaid ? "text-green-500" : "text-primary"}`} />
                </div>
                <div>
                  <h2 className="text-3xl font-black uppercase tracking-tight">
                    {receipt.isFullyPaid ? "Payment Successful!" : "Partial Payment Received"}
                  </h2>
                  <p className="text-foreground/60 mt-2">
                    {receipt.isFullyPaid
                      ? `Your ${serviceName} booking has been confirmed.`
                      : `We received your payment. $${receipt.remainingAmount.toFixed(2)} is still due, so the booking is not confirmed yet.`}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 text-left">
                  <div className="p-4 rounded-xl bg-white/5 border border-white/10">
                    <p className="text-[10px] text-foreground/40 font-black uppercase tracking-widest">Paid so far</p>
                    <p className="text-xl font-black text-foreground">${receipt.paidAmount.toFixed(2)}</p>
                  </div>
                  <div className="p-4 rounded-xl bg-white/5 border border-white/10">
                    <p className="text-[10px] text-foreground/40 font-black uppercase tracking-widest">Remaining</p>
                    <p className={`text-xl font-black ${receipt.isFullyPaid ? "text-green-500" : "text-primary"}`}>
                      ${receipt.remainingAmount.toFixed(2)}
                    </p>
                  </div>
                </div>

                {receipt.refundedAmount !== undefined && receipt.refundedAmount > 0 && (
                  <p className="text-xs text-amber-400">
                    ${receipt.refundedAmount.toFixed(2)} was returned to your card because the balance was already covered.
                  </p>
                )}

                <div className="flex flex-col sm:flex-row gap-3">
                  {!receipt.isFullyPaid && (
                    <Button
                      onClick={() => { setReceipt(null); setError(null); }}
                      className="flex-1 blue-gradient text-white border-none h-12 font-black uppercase tracking-widest text-xs"
                    >
                      Pay the Remaining ${receipt.remainingAmount.toFixed(2)}
                    </Button>
                  )}
                  <Button asChild variant="outline" className="flex-1 border-white/10 h-12 font-black uppercase tracking-widest text-xs">
                    <Link href="/dashboard">View My Installations</Link>
                  </Button>
                </div>

                {signedIn === false && (
                  <div className="rounded-2xl border border-white/10 bg-white/5 p-5 text-left space-y-3">
                    <p className="text-[10px] font-black uppercase tracking-widest text-primary">Keep this booking</p>
                    <p className="text-sm text-foreground/60">
                      Create a free account with a one-time email link and this order joins your history — no password to remember.
                    </p>
                    <Button
                      asChild
                      variant="outline"
                      className="w-full border-white/10 h-11 font-black uppercase tracking-widest text-[10px]"
                    >
                      <Link href="/auth/claim">Save this booking</Link>
                    </Button>
                  </div>
                )}
              </div>
            ) : splitLegs.length > 1 && splitResumeIndex !== null ? (
              <div className="space-y-5">
                <SplitPaymentProgress
                  legs={splitLegs}
                  currentIndex={splitResumeIndex}
                  paidCents={splitPaidCents}
                  failed
                />
                <div className="flex items-start gap-3 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400">
                  <XCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />
                  <p className="text-sm">
                    {error || `Card ${splitResumeIndex + 1} could not be charged.`} The cards you already paid are kept,
                    so you can retry this one to finish the payment.
                  </p>
                </div>
                <Button
                  onClick={() => startLeg(splitLegs[splitResumeIndex], false, splitResumeIndex)}
                  disabled={creating}
                  className="w-full h-14 blue-gradient text-white border-none text-lg font-black uppercase tracking-widest shadow-xl shadow-primary/20"
                >
                  {creating ? (
                    <><Loader2 className="mr-2 h-5 w-5 animate-spin" />Preparing...</>
                  ) : (
                    <><CreditCard className="mr-2 h-5 w-5" />Retry Card {splitResumeIndex + 1} for ${(splitLegs[splitResumeIndex] / 100).toFixed(2)}</>
                  )}
                </Button>
                <button
                  type="button"
                  onClick={() => { setSplitLegs([]); setSplitIndex(0); setSplitPaidCents(0); setSplitResumeIndex(null); setError(null); }}
                  className="w-full text-[10px] font-black uppercase tracking-widest text-foreground/40 hover:text-foreground transition-colors"
                >
                  Pay the rest another way
                </button>
              </div>
            ) : clientSecret ? (
              <div className="space-y-4">
                {splitLegs.length > 1 && (
                  <SplitPaymentProgress legs={splitLegs} currentIndex={splitIndex} paidCents={splitPaidCents} />
                )}
                <Elements
                  key={clientSecret}
                  stripe={stripePromise}
                  options={{
                    clientSecret,
                    appearance: {
                      theme: "night",
                      variables: {
                        colorPrimary: "#0066FF",
                        colorBackground: "#1a1a1a",
                        colorText: "#ffffff",
                        colorDanger: "#ef4444",
                        fontFamily: "system-ui, sans-serif",
                        borderRadius: "12px",
                      },
                      rules: {
                        ".Input": {
                          backgroundColor: "rgba(255, 255, 255, 0.05)",
                          border: "1px solid rgba(255, 255, 255, 0.1)",
                        },
                        ".Input:focus": {
                          border: "1px solid #0066FF",
                          boxShadow: "0 0 0 1px #0066FF",
                        },
                        ".Tab": {
                          backgroundColor: "rgba(255, 255, 255, 0.05)",
                          border: "1px solid rgba(255, 255, 255, 0.1)",
                        },
                        ".Tab--selected": {
                          backgroundColor: "#0066FF",
                          border: "1px solid #0066FF",
                        },
                      },
                    },
                  }}
                >
                  <CheckoutForm
                    bookingId={bookingId}
                    amount={payAmount}
                    serviceName={serviceName}
                    agreedToTOS={agreedToTOS}
                    setAgreedToTOS={setAgreedToTOS}
                    onRecorded={handleRecorded}
                    cardProgress={splitLegs.length > 1 ? `Card ${splitIndex + 1} of ${splitLegs.length}` : undefined}
                  />
                </Elements>
                <button
                  type="button"
                  onClick={() => { setClientSecret(null); setAgreedToTOS(false); setSplitLegs([]); setSplitIndex(0); setSplitPaidCents(0); setSplitResumeIndex(null); setError(null); }}
                  className="w-full text-[10px] font-black uppercase tracking-widest text-foreground/40 hover:text-foreground transition-colors"
                >
                  Change the amount
                </button>
              </div>
            ) : remaining <= 0.004 ? (
              <div className="text-center space-y-6 py-8">
                <div className="mx-auto w-20 h-20 rounded-full bg-green-500/20 flex items-center justify-center">
                  <CheckCircle2 className="h-10 w-10 text-green-500" />
                </div>
                <div>
                  <h2 className="text-3xl font-black uppercase tracking-tight">Paid in Full</h2>
                  <p className="text-foreground/60 mt-2">This booking has no remaining balance.</p>
                </div>
                <Button asChild className="blue-gradient text-white border-none h-12 px-8 font-black uppercase tracking-widest text-xs">
                  <Link href="/dashboard">View My Installations</Link>
                </Button>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                    <p className="text-[9px] text-foreground/40 font-black uppercase tracking-widest">Total</p>
                    <p className="text-sm font-black">${(summary?.totalAmount ?? 0).toFixed(2)}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                    <p className="text-[9px] text-foreground/40 font-black uppercase tracking-widest">Paid</p>
                    <p className="text-sm font-black">${(summary?.paidAmount ?? 0).toFixed(2)}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-primary/10 border border-primary/20">
                    <p className="text-[9px] text-primary font-black uppercase tracking-widest">Remaining</p>
                    <p className="text-sm font-black text-primary">${remaining.toFixed(2)}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <label htmlFor="amount" className="text-[10px] font-black uppercase tracking-widest text-foreground/50">
                    Amount to pay now
                  </label>
                  <Input
                    id="amount"
                    type="number"
                    min="0.50"
                    max={remaining.toFixed(2)}
                    step="0.01"
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(e) => { setAmountInput(e.target.value); setError(null); }}
                    className="bg-white/5 border-white/10 h-12 text-lg font-bold"
                  />
                  <p className="text-[10px] font-bold uppercase tracking-wider text-foreground/40 leading-relaxed">
                    Pay any amount up to ${remaining.toFixed(2)}. Split the balance across as many payments as you need — the booking stays pending until the total is paid.
                  </p>
                  {!splitAcrossCards && (
                    <div className="space-y-2 pt-1">
                      <label htmlFor="store-credit-code" className="text-[10px] font-black uppercase tracking-widest text-foreground/50">
                        Store credit code (optional)
                      </label>
                      <Input
                        id="store-credit-code"
                        value={creditCode}
                        onChange={(e) => { setCreditCode(e.target.value); setError(null); }}
                        placeholder="CREDIT-XXXXXX"
                        className="bg-white/5 border-white/10 h-11 font-bold uppercase"
                      />
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <label className="flex items-start gap-3 p-4 rounded-xl bg-white/5 border border-white/10 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={splitAcrossCards}
                      onChange={(e) => {
                        setSplitAcrossCards(e.target.checked);
                        setError(null);
                        if (e.target.checked) {
                          const half = Math.round((enteredAmount / 2) * 100) / 100;
                          setCardInputs([half.toFixed(2), Math.max(0.5, Math.round((enteredAmount - half) * 100) / 100).toFixed(2)]);
                        }
                      }}
                      className="h-4 w-4 mt-0.5 rounded border-white/10 bg-white/5 text-primary focus:ring-primary"
                    />
                    <span>
                      <span className="block text-[10px] font-black uppercase tracking-widest">Split this payment across multiple cards</span>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-foreground/40 mt-1">
                        Each card is charged separately for its own amount.
                      </span>
                    </span>
                  </label>

                  {splitAcrossCards && (
                    <div className="space-y-2">
                      {cardInputs.map((value, index) => (
                        <div key={index} className="flex items-center gap-2">
                          <span className="w-16 text-[9px] font-black uppercase tracking-widest text-foreground/50">Card {index + 1}</span>
                          <Input
                            type="number"
                            min="0.50"
                            step="0.01"
                            inputMode="decimal"
                            value={value}
                            onChange={(e) => {
                              const next = [...cardInputs];
                              next[index] = e.target.value;
                              setCardInputs(next);
                              setError(null);
                            }}
                            className="bg-white/5 border-white/10 h-11 flex-1"
                            aria-label={`Amount on card ${index + 1}`}
                          />
                          {cardInputs.length > 2 && (
                            <button
                              type="button"
                              aria-label={`Remove card ${index + 1}`}
                              onClick={() => setCardInputs(cardInputs.filter((_, i) => i !== index))}
                              className="h-11 w-11 rounded-lg border border-white/10 text-foreground/40 hover:text-foreground transition-colors"
                            >
                              <XCircle className="h-4 w-4 mx-auto" />
                            </button>
                          )}
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() => setCardInputs([...cardInputs, ""])}
                          disabled={cardInputs.length >= 4}
                          className="text-[9px] font-black uppercase tracking-widest text-primary hover:underline disabled:opacity-40 disabled:no-underline"
                        >
                          + Add another card
                        </button>
                        <span className="text-[9px] font-black uppercase tracking-widest text-foreground/50">
                          Cards total ${(cardInputs.reduce((sum, value) => sum + (Number(value) || 0), 0)).toFixed(2)} / ${enteredAmount.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {error && (
                  <div className="flex items-center gap-3 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400">
                    <XCircle className="h-5 w-5 flex-shrink-0" />
                    <p className="text-sm">{error}</p>
                  </div>
                )}

                <Button
                  onClick={startPayment}
                  disabled={creating}
                  className="w-full h-14 blue-gradient text-white border-none text-lg font-black uppercase tracking-widest shadow-xl shadow-primary/20"
                >
                  {creating ? (
                    <><Loader2 className="mr-2 h-5 w-5 animate-spin" />Preparing...</>
                  ) : splitAcrossCards ? (
                    <><CreditCard className="mr-2 h-5 w-5" />Pay ${enteredAmount.toFixed(2)} with {Math.max(cardInputs.length, 1)} Cards</>
                  ) : (
                    <><CreditCard className="mr-2 h-5 w-5" />Pay ${enteredAmount.toFixed(2)} Now</>
                  )}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="flex items-center justify-center gap-2 text-xs text-foreground/40 mt-6">
          <Shield className="h-4 w-4" />
          <span>Secured by Stripe. Your payment info is never stored.</span>
        </div>
      </div>
    </div>
  );
}
