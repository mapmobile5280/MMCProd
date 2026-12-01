"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, MapPin, Navigation, X } from "lucide-react";
import { staffFetch } from "@/lib/staff-fetch";
import { MAP_POLL_MS, formatCountdown, secondsUntil, type TechJobPayload } from "@/lib/tech-tracking";
import { TechJobMap } from "@/components/technician/TechJobMap";

/**
 * The technician's 2D map, full screen above the hub.
 *
 * The hub stays mounted underneath — this is an overlay, not a route change, so
 * nothing behind it reloads or loses state. The map's own fast loop moves the
 * marker; this component's job is chrome: ETA, distance, the address and the
 * handoff to turn-by-turn navigation.
 *
 * The ETA text is refreshed far more slowly than the marker (routing costs a
 * request per call), while the countdown ticks locally from the arrival time.
 */
export function TechLiveMapModal({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const [job, setJob] = useState<TechJobPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await staffFetch(`/api/tech/job/${bookingId}`, { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not load this job");
        if (!cancelled) {
          setJob(data as TechJobPayload);
          setError(null);
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Could not load this job");
      }
    };
    void load();
    const timer = window.setInterval(load, MAP_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bookingId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  const countdown = secondsUntil(job?.arrivalAt, now);
  const navigateUrl = job?.destination.label
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(job.destination.label)}`
    : "https://www.google.com/maps";

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] overflow-hidden bg-[#050d12] text-white dark-surface">
      {job ? (
        <TechJobMap
          bookingId={bookingId}
          destination={job.destination}
          fix={job.fix}
          routeGeometry={job.route?.geometry ?? null}
          arrived={job.arrived}
          fill
        />
      ) : (
        <div className="flex h-full items-center justify-center gap-3 text-[10px] font-black uppercase tracking-widest text-white/50">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          {error || "Loading map"}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 h-52 bg-gradient-to-b from-black/85 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/90 to-transparent" />

      <div className="absolute inset-x-3 top-3 flex items-start gap-2">
        <div className="min-w-0 flex-1 rounded-3xl border border-white/10 bg-black/70 px-4 py-3 backdrop-blur-md">
          <p className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-white/45">
            <MapPin className="h-3 w-3 text-primary" /> Drive to
          </p>
          <p className="mt-1 truncate text-sm font-black uppercase tracking-tight">
            {job?.destination.label || "Address pending"}
          </p>
          <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-white/40">
            {[job?.customer.name, job?.vehicle].filter(Boolean).join(" · ") || ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/70 text-white/70 backdrop-blur-md"
          aria-label="Close live map"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="absolute right-3 top-28 rounded-3xl border border-white/10 bg-black/70 px-4 py-3 text-right backdrop-blur-md">
        <p className="text-[9px] font-black uppercase tracking-widest text-white/45">
          {job?.arrived ? "Status" : "Arriving in"}
        </p>
        <p className="mt-0.5 text-3xl font-black leading-none text-primary">
          {job?.arrived ? "On site" : formatCountdown(countdown)}
        </p>
        {job?.distanceMiles != null && (
          <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-white/45">
            {job.distanceMiles.toFixed(1)} mi
          </p>
        )}
      </div>

      <div className="absolute inset-x-3 bottom-6 flex items-center gap-2">
        <a
          href={navigateUrl}
          target="_blank"
          rel="noreferrer"
          className="flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-primary text-[10px] font-black uppercase tracking-widest text-primary-foreground"
        >
          <Navigation className="h-4 w-4" /> Start navigation
        </a>
      </div>
    </div>,
    document.body
  );
}

export default TechLiveMapModal;
