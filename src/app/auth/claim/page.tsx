"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, Mail, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/lib/supabase";

type Phase = "checking" | "sign-in" | "sent" | "unconfirmed" | "claimed" | "error";

function ClaimPanel() {
  const params = useSearchParams();
  const [phase, setPhase] = useState<Phase>("checking");
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [claimed, setClaimed] = useState(0);
  const [savedDetails, setSavedDetails] = useState({ vehicles: 0, addresses: 0 });
  const [sending, setSending] = useState(false);

  const claim = useCallback(async () => {
    try {
      const res = await fetch("/api/orders/claim", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(body.error || "We could not save your orders. Please try again.");
        setPhase("error");
        return;
      }
      setClaimed(Number(body.claimed) || 0);
      setSavedDetails({
        vehicles: Number(body.vehicles) || 0,
        addresses: Number(body.addresses) || 0,
      });
      setPhase("claimed");
    } catch {
      setMessage("We could not reach the server. Please try again.");
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      // Magic links arrive as a PKCE code. The browser client usually exchanges
      // it on load; doing it explicitly covers links opened in a fresh tab.
      const code = params.get("code");
      if (code) {
        await supabase.auth.exchangeCodeForSession(code).catch(() => {});
      }

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (cancelled) return;

      if (!user) {
        setEmail(params.get("email") || "");
        setPhase("sign-in");
        return;
      }

      if (!user.email_confirmed_at) {
        setPhase("unconfirmed");
        return;
      }

      await claim();
    })();

    return () => {
      cancelled = true;
    };
  }, [params, claim]);

  const sendLink = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = email.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setMessage("Enter the email address you used at checkout.");
      return;
    }

    setSending(true);
    setMessage(null);

    const { error } = await supabase.auth.signInWithOtp({
      email: value,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/claim`,
        shouldCreateUser: true,
      },
    });

    setSending(false);

    if (error) {
      setMessage(error.message || "We could not send the link. Please try again.");
      return;
    }

    setSentTo(value);
    setPhase("sent");
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md bg-white/5 border-white/10 backdrop-blur-md">
        <CardHeader className="text-center pb-2">
          <div className="mx-auto w-14 h-14 rounded-full blue-gradient flex items-center justify-center mb-4 shadow-lg shadow-primary/20">
            {phase === "claimed" ? (
              <CheckCircle2 className="h-7 w-7 text-white" />
            ) : phase === "error" ? (
              <XCircle className="h-7 w-7 text-white" />
            ) : phase === "checking" ? (
              <Loader2 className="h-7 w-7 text-white animate-spin" />
            ) : (
              <Mail className="h-7 w-7 text-white" />
            )}
          </div>
          <CardTitle className="text-2xl font-black uppercase tracking-tight italic">
            {phase === "claimed"
              ? "You're all set"
              : phase === "sent"
                ? "Check your inbox"
                : phase === "error"
                  ? "Something went wrong"
                  : phase === "unconfirmed"
                    ? "Confirm your email"
                    : "Save your booking"}
          </CardTitle>
          <p className="text-foreground/60 text-sm mt-2">
            {phase === "claimed"
              ? claimed > 0
                ? `We moved ${claimed} ${claimed === 1 ? "booking" : "bookings"} into your account.`
                : "Your account is ready. Any orders on this address will appear in your dashboard."
              : phase === "sent"
                ? `We emailed a one-time sign-in link to ${sentTo}. Open it on this device to finish.`
                : phase === "error"
                  ? "Nothing was changed."
                  : phase === "unconfirmed"
                    ? "Open the link we emailed you, then come back to this page."
                    : "Sign in with a one-time link — no password — and we will attach the orders you placed with this email."}
          </p>
        </CardHeader>

        <CardContent className="space-y-5">
          {phase === "checking" && (
            <p className="text-center text-[10px] font-black uppercase tracking-widest text-foreground/40">
              Checking your session...
            </p>
          )}

          {phase === "sign-in" && (
            <form onSubmit={sendLink} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="claim-email" className="text-[10px] font-black uppercase tracking-widest text-foreground/50">
                  Email used at checkout
                </label>
                <Input
                  id="claim-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setMessage(null);
                  }}
                  placeholder="you@example.com"
                  className="bg-white/5 border-white/10 h-12"
                />
              </div>

              {message && <p className="text-xs text-red-400">{message}</p>}

              <Button
                type="submit"
                disabled={sending}
                className="w-full h-12 blue-gradient text-white border-none font-black uppercase tracking-widest text-xs"
              >
                {sending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Sending...
                  </>
                ) : (
                  "Email me a sign-in link"
                )}
              </Button>

              <p className="flex items-start gap-2 text-[10px] font-bold uppercase tracking-wider text-foreground/40 leading-relaxed">
                <ShieldCheck className="h-4 w-4 flex-shrink-0 text-primary/60" />
                We only attach orders to this address after you open the link we send it.
              </p>
            </form>
          )}

          {phase === "sent" && (
            <div className="space-y-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPhase("sign-in")}
                className="w-full h-12 border-white/10 font-black uppercase tracking-widest text-xs"
              >
                Use a different email
              </Button>
              <p className="text-[10px] font-bold uppercase tracking-wider text-foreground/40 text-center leading-relaxed">
                The link expires shortly. Check spam if it does not arrive.
              </p>
            </div>
          )}

          {phase === "claimed" && (
            <div className="flex flex-col gap-3">
              {(savedDetails.vehicles > 0 || savedDetails.addresses > 0) && (
                <p className="text-[10px] font-bold uppercase tracking-wider text-foreground/50 text-center leading-relaxed">
                  Also saved to your profile:{" "}
                  {[savedDetails.vehicles > 0 ? "vehicle" : null, savedDetails.addresses > 0 ? "service address" : null]
                    .filter(Boolean)
                    .join(" and ")}
                  . You can add more from your profile.
                </p>
              )}
              <Button
                asChild
                className="w-full h-12 blue-gradient text-white border-none font-black uppercase tracking-widest text-xs"
              >
                <Link href="/dashboard">View my installations</Link>
              </Button>
              <Button
                asChild
                variant="outline"
                className="w-full h-12 border-white/10 font-black uppercase tracking-widest text-xs"
              >
                <Link href="/products">Continue shopping</Link>
              </Button>
            </div>
          )}

          {phase === "unconfirmed" && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setPhase("sign-in")}
              className="w-full h-12 border-white/10 font-black uppercase tracking-widest text-xs"
            >
              Send a new link
            </Button>
          )}

          {phase === "error" && (
            <div className="space-y-4">
              {message && <p className="text-xs text-red-400 text-center">{message}</p>}
              <Button
                type="button"
                onClick={() => {
                  setPhase("checking");
                  void claim();
                }}
                className="w-full h-12 blue-gradient text-white border-none font-black uppercase tracking-widest text-xs"
              >
                Try again
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function ClaimOrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[70vh] flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-accent" />
        </div>
      }
    >
      <ClaimPanel />
    </Suspense>
  );
}
