"use client";

import { useEffect } from "react";
import { staffFetch } from "@/lib/staff-fetch";

/**
 * Posts the technician's GPS while they are driving to a job.
 *
 * The map the customer watches is only as good as this loop: one fix every 30
 * seconds keeps the marker and its ring moving without hammering batteries or
 * the database. A fix is also sent immediately when the job changes, so the
 * customer sees movement the moment a job is accepted rather than on the next
 * tick.
 *
 * Failure is silent by design — a denied location permission must never block
 * the technician from confirming arrival manually, which the job screen allows.
 */
export const BEACON_INTERVAL_MS = 30_000;

export function useTechLocationBeacon(bookingId: string | null | undefined, active: boolean) {
  useEffect(() => {
    if (!active || !bookingId) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    let cancelled = false;

    const send = () => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (cancelled) return;
          void staffFetch("/api/tech/location", {
            method: "POST",
            body: JSON.stringify({
              bookingId,
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              heading: Number.isFinite(position.coords.heading) ? position.coords.heading : null,
              speedMps: Number.isFinite(position.coords.speed) ? position.coords.speed : null,
              accuracyM: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
            }),
          }).catch(() => {});
        },
        () => {
          /* permission denied or no fix: the manual arrival fallback covers it */
        },
        { enableHighAccuracy: true, maximumAge: 20_000, timeout: 15_000 }
      );
    };

    send();
    const timer = window.setInterval(send, BEACON_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bookingId, active]);
}
