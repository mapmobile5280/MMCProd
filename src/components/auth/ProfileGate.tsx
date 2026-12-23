"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/context/AuthContext";
import { profileNeedsOnboarding } from "@/lib/profile-requirements";

/**
 * Keeps a half-finished account from being used.
 *
 * The bridge sends a Google customer to /welcome for their name, phone and
 * birthday, but nothing stopped them from simply navigating somewhere else.
 * Everything that acts as the account (dashboard, cart/checkout, booking) is
 * gated here and bounced back to /welcome until the details are saved.
 *
 * Payment routes enforce the same rule on the server (`incompleteProfileResponse`),
 * so turning JavaScript off does not get around it.
 *
 * Only a profile confirmed complete is remembered. A gate that remembered
 * "incomplete" kept sending the customer back to /welcome after they had
 * already saved, because this component lives in the layout and survives the
 * navigation — the loop the customer saw.
 */
const GATED_PREFIXES = ["/dashboard", "/checkout", "/book"];

function isGated(pathname: string) {
  return GATED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function ProfileGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { user, loading } = useAuth();

  /** The user id whose profile was read and found complete. */
  const [completeFor, setCompleteFor] = useState<string | null>(null);
  const [incomplete, setIncomplete] = useState(false);

  const gated = isGated(pathname);
  const decided = user ? completeFor === user.id : true;

  useEffect(() => {
    if (!user) {
      setCompleteFor(null);
      setIncomplete(false);
      return;
    }
    if (!gated || loading) {
      setIncomplete(false);
      return;
    }
    if (completeFor === user.id) {
      setIncomplete(false);
      return;
    }

    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("full_name, phone_number, birthday, role")
        .eq("id", user.id)
        .maybeSingle();

      if (cancelled) return;
      // A failed read must not lock the customer behind the spinner; the
      // payment APIs check the profile on the server anyway.
      const needsDetails = error ? false : profileNeedsOnboarding(data);

      if (!needsDetails) {
        // Complete is final for this signed-in user. Never redirect from stale
        // state here: after saving on /welcome the gate returns to the gated
        // page while `incomplete` may still hold its old value. Redirecting
        // before this read resolves sent the customer straight back to
        // /welcome and cancelled the read, which was the endless loop.
        setCompleteFor(user.id);
        setIncomplete(false);
        return;
      }

      setIncomplete(true);
      const search = typeof window !== "undefined" ? window.location.search : "";
      // A checkout is already in progress: come straight back to it, and the cart
      // reopens the card form without another round of typing.
      const resume = pathname.startsWith("/checkout") ? `${search ? "&" : "?"}resume=payment` : "";
      const target = `${pathname}${search}${resume}`;
      router.replace(`/welcome?next=${encodeURIComponent(target)}`);
    })();

    return () => {
      cancelled = true;
    };
  }, [user, loading, gated, completeFor, pathname, router]);

  // Show a neutral holding state while the profile is being read, so gated
  // content never flashes before the redirect.
  if (gated && user && (incomplete || !decided)) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  return <>{children}</>;
}
