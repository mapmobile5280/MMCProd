"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { getStripe } from "@/lib/stripe-client";
import { DashboardNav } from "@/components/dashboard/DashboardNav";
import { AddCardDialog } from "@/components/dashboard/AddCardDialog";
import { Button } from "@/components/ui/button";

type SavedCard = {
  id: string;
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  isDefault?: boolean;
};

type CardPolicy = {
  activeJobs: number | null;
  holdAmount: number;
  purchaseCardId: string | null;
  changingPurchaseCardRequiresHold: boolean;
};

function formatHold(amount: number | null | undefined) {
  return `$${Number(amount ?? 20).toFixed(2)}`;
}

const BRAND_STYLES: Record<string, string> = {
  visa: "from-blue-500/25 to-blue-700/10",
  mastercard: "from-orange-500/25 to-red-600/10",
  amex: "from-sky-400/25 to-cyan-600/10",
  discover: "from-amber-400/25 to-orange-600/10",
};

export default function PaymentMethodsPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [cards, setCards] = useState<SavedCard[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [cardPolicy, setCardPolicy] = useState<CardPolicy | null>(null);

  const loadCards = useCallback(async (accessToken: string) => {
    const response = await fetch("/api/payment-methods", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 503) {
      setUnavailable(true);
      return;
    }
    if (!response.ok || data.error) {
      throw new Error(data.error || "Could not load saved cards");
    }
    setCards(Array.isArray(data.cards) ? data.cards : []);
    setCardPolicy(data.cardPolicy || null);
  }, []);

  useEffect(() => {
    async function init() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          router.push("/login?redirect=/dashboard/payment-methods");
          return;
        }

        const { data: session } = await supabase.auth.getSession();
        const accessToken = session?.session?.access_token;
        if (!accessToken) {
          router.push("/login?redirect=/dashboard/payment-methods");
          return;
        }

        setToken(accessToken);
        await loadCards(accessToken);
      } catch (error: any) {
        console.error("Payment methods load error:", error);
        toast.error(error?.message || "Could not load saved cards");
      } finally {
        setLoading(false);
      }
    }

    init();
  }, [router, loadCards]);

  /**
   * Makes a card the default. When the bank asks for approval, Stripe.js shows
   * the prompt here, then the same call is made again to place the remaining
   * authorizations.
   */
  async function setDefaultCard(id: string) {
    if (!token) throw new Error("Sign in again to change your card");

    const call = async () => {
      const response = await fetch("/api/payment-methods", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id }),
      });
      const data = await response.json().catch(() => ({}));
      return { response, data };
    };

    let { response, data } = await call();

    if (response.status === 402 && data.requiresAction && data.clientSecret) {
      const stripe = await getStripe();
      if (!stripe) throw new Error("The bank prompt could not be opened. Try again.");
      const result = await stripe.handleNextAction({ clientSecret: String(data.clientSecret) });
      if (result.error) {
        throw new Error(result.error.message || "The bank did not approve the card.");
      }
      ({ response, data } = await call());
    }

    if (!response.ok || data.error) {
      throw new Error(data.error || "Could not update the default card");
    }

    return Number(data.holdAmount || 0);
  }

  async function startAddCard() {
    if (!token) return;
    try {
      setAdding(true);
      const response = await fetch("/api/payment-methods", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.clientSecret) {
        throw new Error(data.error || "Could not start adding a card");
      }
      setClientSecret(String(data.clientSecret));
      setDialogOpen(true);
    } catch (error: any) {
      toast.error(error?.message || "Could not start adding a card");
    } finally {
      setAdding(false);
    }
  }

  const handleCardSaved = async (paymentMethodId: string | null) => {
    setDialogOpen(false);
    setClientSecret(null);

    // Making the new card the default is what replaces the card paying for an
    // open job, and that is where the $20 authorization is placed.
    let holdError: string | null = null;
    let holdAmount = 0;

    if (paymentMethodId && token) {
      try {
        holdAmount = await setDefaultCard(paymentMethodId);
      } catch (error: any) {
        holdError = error?.message || "Could not make the new card the default card";
      }
    }

    if (token) {
      try {
        await loadCards(token);
      } catch {
        toast.error("Card saved, but the list needs a refresh");
        return;
      }
    }

    if (holdError) {
      toast.error(`${holdError} The card is saved, and your previous card is still on file.`);
    } else if (holdAmount > 0) {
      toast.success(`Card saved — ${formatHold(holdAmount)} authorized, not charged`);
    } else {
      toast.success("Card saved");
    }
  };

  async function makeDefault(card: SavedCard) {
    if (!token || card.isDefault) return;
    try {
      setBusyId(card.id);
      // The call reports the real amount held: one $20 hold per open job.
      const heldAmount = await setDefaultCard(card.id);
      setCards((current) => current.map((item) => ({ ...item, isDefault: item.id === card.id })));
      toast.success(
        heldAmount > 0
          ? `Default card updated — ${formatHold(heldAmount)} authorized, not charged`
          : "Default card updated"
      );
      if (token) await loadCards(token);
    } catch (error: any) {
      toast.error(error?.message || "Could not update the default card");
    } finally {
      setBusyId(null);
    }
  }

  const jobsOpen = (cardPolicy?.activeJobs ?? 0) > 0;

  /** The card paying for an open job can only be replaced, never removed. */
  function removalBlocked(card: SavedCard) {
    return jobsOpen && (cards.length <= 1 || Boolean(card.isDefault));
  }

  function removalHint(card: SavedCard) {
    if (!removalBlocked(card)) return undefined;
    return cards.length <= 1
      ? "Add a replacement card first — a card has to stay on file while a job is open."
      : "Make another card the default first (this places the $20 authorization), then remove this one.";
  }

  async function removeCard(card: SavedCard) {
    if (!token) return;
    if (removalBlocked(card)) {
      toast.error(removalHint(card) || "This card has to stay on file while a job is open");
      return;
    }
    if (!confirm(`Remove the card ending in ${card.last4}?`)) return;

    try {
      setBusyId(card.id);
      const response = await fetch("/api/payment-methods", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ id: card.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || "Could not remove the card");
      setCards((current) => current.filter((item) => item.id !== card.id));
      toast.success("Card removed");
    } catch (error: any) {
      toast.error(error?.message || "Could not remove the card");
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[80vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-12 w-12 animate-spin text-primary" />
          <p className="animate-pulse text-xs font-bold uppercase tracking-widest text-foreground/60">
            Loading payment methods…
          </p>
        </div>
      </div>
    );
  }

  const defaultCard = cards.find((card) => card.isDefault) || cards[0] || null;

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="space-y-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.4em] text-primary">Account</p>
            <h1 className="mt-2 text-4xl font-black uppercase italic tracking-tighter sm:text-5xl">
              Payment methods
            </h1>
            <p className="mt-2 text-sm text-foreground/60">
              Cards are held by Stripe so balances can be settled in one tap.
            </p>
          </div>
          <Button
            onClick={startAddCard}
            disabled={adding || unavailable}
            className="blue-gradient h-11 gap-2 rounded-xl px-5 text-[10px] font-black uppercase tracking-widest text-white"
          >
            {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Add card
          </Button>
        </div>

        <DashboardNav />

        {jobsOpen && (
          <div className="rounded-2xl border border-cyan-500/40 bg-cyan-500/15 px-5 py-4 text-xs font-bold uppercase tracking-widest text-foreground">
            A job is still open, so a card stays on file. You can add a card or make another one the
            default anytime — a {formatHold(cardPolicy?.holdAmount)} authorization is only placed
            when the card paying for a job changes, one per open job.
          </div>
        )}

        {unavailable && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/15 px-5 py-4 text-xs font-bold uppercase tracking-widest text-foreground">
            Card storage is not configured on this deployment yet.
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="glass-card rounded-2xl border border-white/10 p-5">
            <CreditCard className="mb-2 h-5 w-5 text-primary" />
            <p className="text-2xl font-black italic leading-none">{cards.length}</p>
            <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-foreground/40">
              Saved cards
            </p>
          </div>
          <div className="glass-card rounded-2xl border border-white/10 p-5">
            <CheckCircle2 className="mb-2 h-5 w-5 text-emerald-300" />
            <p className="text-2xl font-black italic leading-none uppercase">
              {defaultCard ? `•••• ${defaultCard.last4}` : "—"}
            </p>
            <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-foreground/40">
              Default card
            </p>
          </div>
          <div className="glass-card rounded-2xl border border-white/10 p-5">
            <ShieldCheck className="mb-2 h-5 w-5 text-cyan-300" />
            <p className="text-2xl font-black italic leading-none">PCI</p>
            <p className="mt-1 text-[9px] font-black uppercase tracking-widest text-foreground/40">
              Handled by Stripe
            </p>
          </div>
        </div>

        {cards.length === 0 ? (
          <div className="glass-card rounded-3xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center">
            <Lock className="mx-auto mb-4 h-12 w-12 text-foreground/20" />
            <h2 className="text-xl font-black uppercase tracking-tight">No cards saved yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-foreground/55">
              Add a card now, or let Stripe save the one you use at checkout. Either way, a balance on
              any job can be paid without retyping the number.
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <Button
                onClick={startAddCard}
                disabled={adding || unavailable}
                className="blue-gradient h-11 rounded-xl px-6 font-black uppercase tracking-widest text-white"
              >
                Add my first card
              </Button>
              <Button asChild variant="outline" className="h-11 rounded-xl border-white/10 px-6 font-black uppercase tracking-widest">
                <Link href="/dashboard/jobs">Back to my jobs</Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {cards.map((card) => (
              <div
                key={card.id}
                className={`relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br ${
                  BRAND_STYLES[String(card.brand).toLowerCase()] || "from-white/10 to-white/[0.02]"
                } p-6`}
              >
                {card.isDefault && (
                  <span className="absolute right-4 top-4 rounded-full border border-emerald-400/30 bg-emerald-400/15 px-2.5 py-1 text-[8px] font-black uppercase tracking-widest text-emerald-300">
                    Default
                  </span>
                )}
                <CreditCard className="h-7 w-7 text-foreground/70" />
                <p className="mt-6 text-lg font-black uppercase tracking-widest">
                  {String(card.brand || "card").replace(/_/g, " ")} •••• {card.last4}
                </p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-foreground/45">
                  Expires {String(card.expMonth || "--").padStart(2, "0")}/
                  {String(card.expYear || "--").slice(-2)}
                </p>

                <div className="mt-6 flex gap-2">
                  <Button
                    onClick={() => makeDefault(card)}
                    disabled={card.isDefault || busyId === card.id}
                    variant="outline"
                    className="h-9 flex-1 rounded-xl border-white/15 bg-white/5 text-[9px] font-black uppercase tracking-widest"
                  >
                    {busyId === card.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Make default"}
                  </Button>
                  <Button
                    onClick={() => removeCard(card)}
                    disabled={busyId === card.id || removalBlocked(card)}
                    title={removalHint(card)}
                    variant="ghost"
                    className="h-9 rounded-xl text-[9px] font-black uppercase tracking-widest text-foreground/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-40"
                    aria-label={
                      removalBlocked(card)
                        ? `Card ending ${card.last4} has to stay on file while a job is open`
                        : `Remove card ending ${card.last4}`
                    }
                  >
                    {removalBlocked(card) ? (
                      <Lock className="h-4 w-4" />
                    ) : (
                      <Trash2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        <p className="text-center text-[9px] font-bold uppercase tracking-widest text-foreground/35">
          Card numbers never touch our servers. A $20 authorization (not a charge) confirms a
          replacement card for each open job while that job still needs it. It stays pullable until
          the 24-hour settlement window after the appointment closes, then is released, and it is
          captured only for a late cancellation or reschedule of that job.
        </p>
      </div>

      <AddCardDialog
        open={dialogOpen}
        clientSecret={clientSecret}
        onClose={() => {
          setDialogOpen(false);
          setClientSecret(null);
        }}
        onConfirmed={handleCardSaved}
      />
    </div>
  );
}
