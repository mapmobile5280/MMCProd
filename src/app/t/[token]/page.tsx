"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Loader2, MapPin } from "lucide-react";
import { TrackingScreen } from "@/components/customer/TechTracking";
import { PUBLIC_TRACK_POLL_MS, type TrackingPayload } from "@/lib/tech-tracking";

/**
 * The link a customer receives by text or email.
 *
 * It renders the same tracking surface the signed-in dashboard shows, but with
 * the token in the URL as its only credential, so a customer never has to create
 * an account to watch their technician arrive. The page is deliberately excluded
 * from indexing: the URL is a private capability.
 */
export default function PublicTrackPage() {
  const params = useParams<{ token: string }>();
  const token = String(params?.token || "");

  const [data, setData] = useState<TrackingPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch(`/api/track/${token}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "This tracking link is not valid.");
      setData(body as TrackingPayload);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "This tracking link is not valid.");
    }
  }, [token]);

  useEffect(() => {
    void load();
    // The full payload is refreshed on the link's own cadence; the map inside
    // runs its own fast loop.
    const timer = window.setInterval(() => void load(), PUBLIC_TRACK_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.title = "Track your installation | MAPmobile";
      const meta = document.createElement("meta");
      meta.name = "robots";
      meta.content = "noindex, nofollow";
      document.head.appendChild(meta);
      return () => meta.remove();
    }
  }, []);

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#050d12] px-8 text-center">
        <MapPin className="h-7 w-7 text-primary" />
        <h1 className="text-lg font-black uppercase tracking-tight text-white">Tracking link unavailable</h1>
        <p className="max-w-xs text-sm text-white/50">{error}</p>
        <Link
          href="/contact"
          className="mt-2 rounded-xl bg-primary px-4 py-2 text-[10px] font-black uppercase tracking-widest text-primary-foreground"
        >
          Contact us
        </Link>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-3 bg-[#050d12] text-[10px] font-black uppercase tracking-widest text-white/50">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        Loading your technician
      </div>
    );
  }

  return (
    <TrackingScreen
      data={data}
      label={data.tracking.label}
      onClose={() => undefined}
      onRefresh={() => void load()}
      standalone
      livePath={`/api/track/${token}/location`}
      callPath={`/api/track/${token}/call`}
    />
  );
}
