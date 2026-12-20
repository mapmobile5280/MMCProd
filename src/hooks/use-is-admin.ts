"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { isFullAccessRole, normalizeAccessLevel } from "@/lib/rbac";

const CATALOG_EDIT_PERMISSIONS = [
  "products.manage",
  "site.manage",
  "installations.manage",
];

/**
 * Reports whether the signed-in visitor may use inline catalog editors.
 *
 * This only controls the UI. The writes are still enforced by the RBAC
 * policies on the catalog tables and by server routes.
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
        .select("role, access_level, staff_removed_at")
        .eq("id", user.id)
        .maybeSingle();

      if (cancelled) return;
      if (!profile || profile.staff_removed_at) {
        setIsAdmin(false);
        return;
      }
      if (isFullAccessRole(profile.role)) {
        setIsAdmin(true);
        return;
      }

      const { data: grants } = await supabase
        .from("role_permissions")
        .select("permission_key, min_level")
        .eq("role", profile.role);

      if (cancelled) return;
      const level = normalizeAccessLevel(profile.access_level);
      setIsAdmin(
        (grants ?? []).some(
          (grant) =>
            CATALOG_EDIT_PERMISSIONS.includes(String(grant.permission_key)) &&
            Number(grant.min_level ?? 1) <= level
        )
      );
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
