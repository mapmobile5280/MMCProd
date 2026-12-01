"use client";

import { useEffect, useRef, useState } from "react";
import { staffFetch } from "@/lib/staff-fetch";
import type { TrackingPayload } from "@/lib/tech-tracking";

export type LiveFix = TrackingPayload["fix"];

/** The camera-visible refresh for the map; the page itself polls far slower. */
/**
 * Four seconds: the marker slides between fixes, so a gap this size still reads as
 * steady movement (production ride apps push every 4-8s), and the map makes a
 * quarter of the requests a one-second loop would.
 */
export const LIVE_FIX_POLL_MS = 4_000;

/** The same cadence as a sentence, so screens describe the loop they actually run. */
export const LIVE_FIX_POLL_SECONDS = Math.round(LIVE_FIX_POLL_MS / 1_000);

/**
 * Polls only the technician's position, every LIVE_FIX_POLL_MS.
 *
 * This exists so that "live map" means live map: the marker, its ring and the
 * line to the address move on the fast cadence while the surrounding page keeps
 * its own slower refresh and does not re-render. State lives in the component
 * that calls the hook, so only that component updates.
 *
 * A failed poll keeps the last known fix rather than blanking the marker.
 */
export function useLiveFix(
  bookingId: string | null | undefined,
  enabled: boolean,
  path?: string
): LiveFix {
  const [fix, setFix] = useState<LiveFix>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !bookingId) return;

    let cancelled = false;
    const tick = async () => {
      try {
        const endpoint = path || `/api/tracking/${bookingId}/location`;
        const res = await staffFetch(endpoint, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { fix: LiveFix };
        if (!cancelled && mounted.current) setFix(data.fix ?? null);
      } catch {
        /* keep the last fix; the slower full poll will catch up */
      }
    };

    void tick();
    const timer = window.setInterval(tick, LIVE_FIX_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bookingId, enabled, path]);

  return fix;
}
