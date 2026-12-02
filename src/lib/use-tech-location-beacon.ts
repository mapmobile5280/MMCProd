"use client";

import { useEffect } from "react";
import { staffFetch } from "@/lib/staff-fetch";

/**
 * Posts the technician's GPS while they are driving to a job.
 *
 * The map the customer watches is only as good as this loop. `watchPosition`
 * keeps a current fix for the whole drive and a new one is posted at most every
 * BEACON_MIN_GAP_MS, which is what makes the car move on the customer's screen
 * a few seconds at a time instead of jumping once every half minute. Throttling
 * the post (rather than the watch) keeps the fix fresh without waking the GPS
 * radio for every frame.
 *
 * Failure is silent by design — a denied location permission must never block
 * the technician from confirming arrival manually, which the job screen allows.
 */
export const BEACON_MIN_GAP_MS = 10_000;

export function useTechLocationBeacon(bookingId: string | null | undefined, active: boolean) {
  useEffect(() => {
    if (!active || !bookingId) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) return;

    let cancelled = false;
    let lastSent = 0;

    const send = (position: GeolocationPosition) => {
      if (cancelled) return;
      const now = Date.now();
      if (now - lastSent < BEACON_MIN_GAP_MS) return;
      lastSent = now;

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
    };

    const watchId = navigator.geolocation.watchPosition(send, () => {
      /* permission denied or no fix: the manual arrival fallback covers it */
    }, { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 });

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [bookingId, active]);
}
