"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { Car, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Exchanges the one-time token from /auth/bridge for a Supabase session, in the
 * browser, so the same cookie the rest of the app reads is what gets set.
 */
function FinishSignIn() {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const tokenHash = params.get("token_hash");
      const next = params.get("next") || "/dashboard";

      if (!tokenHash) {
        setError("This sign-in link is incomplete. Please start again.");
        return;
      }

      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: "magiclink",
      });

      const session = data?.session;
      if (verifyError || !session) {
        if (!cancelled) setError(verifyError?.message || "We could not confirm your sign-in.");
        return;
      }

      await fetch("/api/auth/ensure-profile", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
      }).catch(() => null);

      if (cancelled) return;
      const target = next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
      window.location.replace(target);
    })();

    return () => {
      cancelled = true;
    };
  }, [params]);

  return (
    <div className="flex min-h-[80vh] items-center justify-center px-4">
      <div className="glass-card w-full max-w-md rounded-3xl border border-white/10 p-10 text-center">
        <Link href="/" className="mb-6 inline-flex items-center gap-2 text-2xl font-bold tracking-tighter">
          <Car className="h-8 w-8 text-primary" />
          <span>MAP<span className="text-primary">MOBILE</span></span>
        </Link>

        {error ? (
          <div className="space-y-6">
            <XCircle className="mx-auto h-12 w-12 text-red-400" />
            <div>
              <h1 className="text-xl font-black uppercase tracking-tight">Sign-in failed</h1>
              <p className="mt-2 text-sm text-foreground/60">{error}</p>
            </div>
            <Button asChild className="blue-gradient h-12 w-full border-none font-black uppercase tracking-widest">
              <Link href="/login">Back to sign in</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <Loader2 className="mx-auto h-10 w-10 animate-spin text-primary" />
            <h1 className="text-xl font-black uppercase tracking-tight">Finishing sign-in</h1>
            <p className="text-sm text-foreground/60">One moment while we open your account.</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function BridgeCompletePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[80vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      }
    >
      <FinishSignIn />
    </Suspense>
  );
}
