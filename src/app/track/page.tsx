"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function TrackLoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<"number" | "code">("number");
  const [bookingNumber, setBookingNumber] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const requestCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const res = await fetch("/api/guest/request-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingNumber }),
      });
      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(body.error || "We could not send a code. Please try again.");
        return;
      }

      setStep("code");
    } catch {
      setError("We could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const res = await fetch("/api/guest/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingNumber, code }),
      });
      const body = await res.json().catch(() => ({}));

      if (!res.ok || !body.bookingId || !body.token) {
        setError(body.error || "That code did not work. Check the email and try again.");
        return;
      }

      router.push(`/track/${body.bookingId}?token=${encodeURIComponent(body.token)}`);
    } catch {
      setError("We could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md bg-white/5 border-white/10 backdrop-blur-md">
        <CardHeader className="text-center pb-2">
          <div className="mx-auto w-14 h-14 rounded-full blue-gradient flex items-center justify-center mb-4 shadow-lg shadow-primary/20">
            {step === "number" ? (
              <KeyRound className="h-7 w-7 text-white" />
            ) : (
              <Mail className="h-7 w-7 text-white" />
            )}
          </div>
          <CardTitle className="text-2xl font-black uppercase tracking-tight italic">
            {step === "number" ? "Track your order" : "Enter your code"}
          </CardTitle>
          <p className="text-foreground/60 text-sm mt-2">
            {step === "number"
              ? "Use the 8-character booking number from your receipt. We will email a one-time code — no account needed."
              : `We emailed an 8-digit code for order ${bookingNumber}. It expires in 10 minutes.`}
          </p>
        </CardHeader>

        <CardContent className="space-y-4">
          {step === "number" ? (
            <form onSubmit={requestCode} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="booking-number" className="text-[10px] font-black uppercase tracking-widest text-foreground/50">
                  Booking number
                </label>
                <Input
                  id="booking-number"
                  required
                  autoComplete="off"
                  value={bookingNumber}
                  onChange={(event) => {
                    setBookingNumber(event.target.value.toUpperCase());
                    setError(null);
                  }}
                  placeholder="3F2A9C1B"
                  maxLength={11}
                  className="bg-white/5 border-white/10 h-12 font-mono tracking-widest uppercase"
                />
              </div>

              {error && <p className="text-xs text-red-400">{error}</p>}

              <Button
                type="submit"
                disabled={busy}
                className="w-full h-12 blue-gradient text-white border-none font-black uppercase tracking-widest text-xs"
              >
                {busy ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Sending...
                  </>
                ) : (
                  "Email me a code"
                )}
              </Button>
            </form>
          ) : (
            <form onSubmit={verifyCode} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="access-code" className="text-[10px] font-black uppercase tracking-widest text-foreground/50">
                  8-digit code
                </label>
                <Input
                  id="access-code"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 8));
                    setError(null);
                  }}
                  placeholder="00000000"
                  className="bg-white/5 border-white/10 h-12 font-mono text-xl tracking-[0.4em] text-center"
                />
              </div>

              {error && <p className="text-xs text-red-400">{error}</p>}

              <Button
                type="submit"
                disabled={busy || code.length !== 8}
                className="w-full h-12 blue-gradient text-white border-none font-black uppercase tracking-widest text-xs"
              >
                {busy ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Checking...
                  </>
                ) : (
                  "Open my order"
                )}
              </Button>

              <button
                type="button"
                onClick={() => {
                  setStep("number");
                  setCode("");
                  setError(null);
                }}
                className="w-full text-[10px] font-black uppercase tracking-widest text-foreground/40 hover:text-foreground transition-colors"
              >
                Use a different booking number
              </button>
            </form>
          )}

          <p className="text-[10px] font-bold uppercase tracking-wider text-foreground/40 text-center leading-relaxed">
            Have an account?{" "}
            <Link href="/auth/claim" className="text-primary hover:underline">
              Sign in with your email
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
