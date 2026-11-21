"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { supabase } from "@/lib/supabase";

interface GuestEnrollCardProps {
  bookingId: string;
  token: string;
  emailHint: string;
}

/**
 * This session already proved control of the order with the emailed code, so the
 * account is created from the booking's own address — no second magic link.
 */
export function GuestEnrollCard({ bookingId, token, emailHint }: GuestEnrollCardProps) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enroll = async (event: React.FormEvent) => {
    event.preventDefault();

    if (password.length < 8) {
      setError("Choose a password of at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The passwords do not match.");
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const res = await fetch("/api/guest/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId, token, password }),
      });
      const body = await res.json().catch(() => ({}));

      if (!res.ok || !body.email) {
        setError(body.error || "We could not create the account. Please try again.");
        return;
      }

      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: body.email,
        password,
      });

      if (signInError) {
        // The account exists; the customer can sign in from the normal page.
        router.push("/login");
        return;
      }

      router.push("/dashboard");
    } catch {
      setError("We could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="bg-primary/5 border-primary/20">
      <CardContent className="pt-6 space-y-4">
        <div>
          <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
            <UserPlus className="h-4 w-4" />
            Save my details
          </p>
          <p className="text-sm text-foreground/60 mt-2">
            Turn this order into an account on <span className="font-bold text-foreground">{emailHint}</span>. Your
            vehicle, service address and order history come with it. Optional — this link keeps working either way.
          </p>
        </div>

        <form onSubmit={enroll} className="space-y-3">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setError(null);
            }}
            placeholder="Create a password (8+ characters)"
            className="bg-white/5 border-white/10 h-11"
            aria-label="New password"
          />
          <Input
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value);
              setError(null);
            }}
            placeholder="Confirm password"
            className="bg-white/5 border-white/10 h-11"
            aria-label="Confirm password"
          />

          {error && <p className="text-xs text-red-400">{error}</p>}

          <Button
            type="submit"
            disabled={busy}
            className="w-full blue-gradient text-white border-none h-11 font-black uppercase tracking-widest text-xs"
          >
            {busy ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Creating...
              </>
            ) : (
              <>
                <CheckCircle2 className="mr-2 h-4 w-4" />
                Create my account
              </>
            )}
          </Button>
        </form>

        <p className="text-[10px] font-bold uppercase tracking-wider text-foreground/40 text-center leading-relaxed">
          Already have an account?{" "}
          <Link href="/auth/claim" className="text-primary hover:underline">
            Sign in with your email
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
