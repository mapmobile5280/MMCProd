"use client";

import { useEffect, useRef, useState } from "react";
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
 */
const GATED_PREFIXES = ["/dashboard", "/checkout", "/book"];

function isGated(pathname: string) {
  return GATED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function ProfileGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { user, loading } = useAuth();

  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const pending = useRef<string | null>(null);

  const gated = isGated(pathname);

  useEffect(() => {
    if (!gated || loading || !user) return;
    if (checkedFor === user.id) return;
    if (pending.current === user.id) return;

    pending.current = user.id;
    let cancelled = false;

    (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("full_name, phone_number, birthday, role")
        .eq("id", user.id)
        .maybeSingle();

      if (cancelled) return;
      setIncomplete(profileNeedsOnboarding(data));
      setCheckedFor(user.id);
      pending.current = null;
    })();

    return () => {
      cancelled = true;
      pending.current = null;
    };
  }, [gated, loading, user, checkedFor]);

  useEffect(() => {
    if (!gated || !incomplete || !user) return;
    const target = `${pathname}${typeof window !== "undefined" ? window.location.search : ""}`;
    router.replace(`/welcome?next=${encodeURIComponent(target)}`);
  }, [gated, incomplete, pathname, router, user]);

  // Show a neutral holding state while the profile is being read, so gated
  // content never flashes before the redirect.
  if (gated && user && (checkedFor !== user.id || incomplete)) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  return <>{children}</>;
}
