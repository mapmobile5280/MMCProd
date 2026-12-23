"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { safeNextPath } from "@/lib/redirect";
import { developerAllowedHere, isStaffRole, roleHome } from "@/lib/roles";
import { Car, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

function CallbackContent() {
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const finish = async () => {
      const code = searchParams.get("code");
      const oauthError = searchParams.get("error_description") || searchParams.get("error");
      const staffDoor = searchParams.get("mode") === "staff";

      if (oauthError) {
        setError(oauthError);
        return;
      }

      // PKCE flow returns a code; the implicit flow returns tokens in the hash.
      if (code) {
        const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
        if (exchangeError) console.warn("OAuth code exchange failed, falling back to session:", exchangeError.message);
      }

      for (let attempt = 0; attempt < 30; attempt += 1) {
        const { data } = await supabase.auth.getSession();
        if (data.session) {
          await fetch("/api/auth/ensure-profile", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${data.session.access_token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ provider: "google" }),
          }).catch(() => null);

          if (cancelled) return;

          // Role lives on the profile, not in ?next=: staff go to the console
          // their role works in, and the staff door refuses a customer's
          // Google account instead of signing it in.
          const { data: profile } = await supabase
            .from("profiles")
            .select("role")
            .eq("id", data.session.user.id)
            .maybeSingle();
          if (cancelled) return;

          if (profile?.role === "developer" && !developerAllowedHere()) {
            await supabase.auth.signOut();
            window.location.replace("/login?error=developer-prod");
            return;
          }

          if (staffDoor && !isStaffRole(profile?.role)) {
            await supabase.auth.signOut();
            window.location.replace("/login?mode=staff&error=not-staff");
            return;
          }

          // The guard keeps a crafted `next=//host` from leaving the site.
          const target = isStaffRole(profile?.role)
            ? roleHome(profile?.role)
            : safeNextPath(searchParams.get("next"));
          setReady(true);
          window.location.replace(target);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }

      if (!cancelled) setError("We could not confirm your sign-in. Please try again.");
    };

    finish();

    return () => {
      cancelled = true;
    };
  }, [searchParams]);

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
            {ready ? (
              <CheckCircle2 className="mx-auto h-12 w-12 text-green-400" />
            ) : (
              <Loader2 className="mx-auto h-12 w-12 animate-spin text-primary" />
            )}
            <h1 className="text-xl font-black uppercase tracking-tight">Signing you in</h1>
            <p className="text-sm text-foreground/60">Restoring your saved vehicles, addresses and appointments...</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[80vh] items-center justify-center">
          <Loader2 className="h-10 w-10 animate-spin text-primary" />
        </div>
      }
    >
      <CallbackContent />
    </Suspense>
  );
}
