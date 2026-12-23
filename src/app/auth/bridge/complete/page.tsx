"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { safeNextPath } from "@/lib/redirect";
import { profileNeedsOnboarding } from "@/lib/profile-requirements";
import { developerAllowedHere, isStaffRole, roleHome } from "@/lib/roles";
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
      const attempt = Number(params.get("attempt") ?? "0") || 0;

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
        if (cancelled) return;
        // Magic tokens are single use, so a second bridge request (or a cold
        // start that re-ran the handler) can leave this one already spent.
        // The better-auth cookie is still valid, so ask the bridge for a fresh
        // token once instead of dead-ending the customer on an error page.
        if (attempt < 1) {
          const retry = new URLSearchParams({
            next,
            retry: String(attempt + 1),
            mode: params.get("mode") || "customer",
          });
          window.location.replace(`/auth/bridge?${retry.toString()}`);
          return;
        }
        setError(verifyError?.message || "We could not confirm your sign-in.");
        return;
      }

      const profileResponse = await fetch("/api/auth/ensure-profile", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ provider: "google" }),
      }).catch(() => null);
      const payload = profileResponse
        ? await profileResponse.json().catch(() => null)
        : null;

      if (cancelled) return;
      const target = safeNextPath(next);
      // Google only hands over a name and an email, so a customer who has not
      // given us a phone and a birthday yet finishes the account first.
      const role = payload?.profile?.role as string | undefined;
      if (role === "developer" && !developerAllowedHere()) {
        await supabase.auth.signOut();
        window.location.replace("/login?error=developer-prod");
        return;
      }
      const staffDoor = params.get("mode") === "staff";
      // The staff door admits staff only, exactly like the staff password form:
      // a Google account that belongs to a customer is turned away instead of
      // being quietly signed in on the customer side.
      if (staffDoor && !isStaffRole(role)) {
        await supabase.auth.signOut();
        window.location.replace("/login?mode=staff&error=not-staff");
        return;
      }
      const needsDetails = profileNeedsOnboarding(payload?.profile);
      // Staff never land in the customer console, whatever ?next= said.
      const destination = isStaffRole(role) ? roleHome(role) : target;
      window.location.replace(
        !isStaffRole(role) && needsDetails && !destination.startsWith("/welcome")
          ? `/welcome?next=${encodeURIComponent(destination)}`
          : destination
      );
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
          <span>MAP<span className="text-primary">mobile</span></span>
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
