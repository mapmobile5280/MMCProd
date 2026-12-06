"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

/**
 * "Continue with Google", for every screen that offers it.
 *
 * The app's own better-auth Google client is tried first, because it does not
 * depend on the Supabase project's Google provider being enabled. If that
 * provider is not configured (or Google rejects the request), the button falls
 * back to Supabase's OAuth flow, so whichever one is set up is the one that
 * signs the customer in.
 */
export function GoogleAuthButton({
  next = "/dashboard",
  mode = "customer",
  onBeforeRedirect,
  label = "Continue with Google",
}: {
  next?: string;
  /**
   * Which door the person used. "staff" carries through the Google round trip
   * so the callback can refuse a customer's Google account instead of quietly
   * signing it in on the customer side.
   */
  mode?: "customer" | "staff";
  onBeforeRedirect?: () => void | Promise<void>;
  label?: string;
}) {
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    setLoading(true);
    try {
      await onBeforeRedirect?.();
      const target = next || "/dashboard";

      // 1) The app's better-auth Google client, bridged into a Supabase session.
      try {
        const { error } = await authClient.signIn.social({
          provider: "google",
          callbackURL: `${window.location.origin}/auth/bridge?next=${encodeURIComponent(target)}&mode=${mode}`,
          errorCallbackURL: `${window.location.origin}/login${mode === "staff" ? "?mode=staff" : ""}`,
        });
        // Success means the browser is already on its way to Google.
        if (!error) return;
      } catch {
        // Provider missing or unreachable: use Supabase below.
      }

      // 2) Supabase's own Google provider, when the project has it enabled.
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(target)}&mode=${mode}`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: { prompt: "select_account" },
        },
      });

      if (error) {
        toast.error(error.message);
        setLoading(false);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Google sign-in is unavailable");
      setLoading(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      onClick={handleClick}
      disabled={loading}
      className="h-12 w-full rounded-xl border-white/15 bg-white/5 font-bold text-sm hover:bg-white/10"
    >
      {loading ? (
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
      ) : (
        <svg className="mr-2 h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A11.99 11.99 0 0 0 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.27 14.29a7.2 7.2 0 0 1 0-4.58V6.62H1.29a12 12 0 0 0 0 10.76l3.98-3.09Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
          />
        </svg>
      )}
      {label}
    </Button>
  );
}
