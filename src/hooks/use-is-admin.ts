"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * Reports whether the signed-in visitor has the admin role.
 *
 * Public catalog pages use this to show their inline editors only to admins;
 * the writes themselves are still enforced by Supabase row level security.
 */
export function useIsAdmin() {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function check() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (cancelled) return;

      if (!user) {
        setIsAdmin(false);
        return;
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle();

      if (!cancelled) setIsAdmin(profile?.role === "admin");
    }

    check().catch(() => {
      if (!cancelled) setIsAdmin(false);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange(() => {
      check().catch(() => {});
    });

    return () => {
      cancelled = true;
      subscription.subscription.unsubscribe();
    };
  }, []);

  return isAdmin;
}
