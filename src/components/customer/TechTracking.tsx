"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import {
  Car,
  Loader2,
  MapPin,
  MessageSquare,
  Minus,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { staffFetch } from "@/lib/staff-fetch";
import { useLiveFix } from "@/lib/use-live-fix";
import { slideMarker } from "@/lib/map-slide";
import {
  ARRIVAL_RADIUS_MILES,
  CARD_POLL_MS,
  MAP_POLL_MS,
  TECH_RING_RADIUS_MILES,
  circlePolygon,
  formatCountdown,
  formatFixAge,
  phaseLabel,
  secondsUntil,
  type TrackingPayload,
} from "@/lib/tech-tracking";

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || "";

/** The brand colour comes from the theme token, so the map matches the site. */
function brandColor() {
  if (typeof window === "undefined") return "#22d3ee";
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--primary").trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw) ? raw : "#22d3ee";
}

type TrackingResponse = TrackingPayload & { phaseLabel?: string };

async function authHeader(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
}

/**
 * The customer's live view of an installation on its way.
 *
 * Layout follows the ride-hailing pattern: full-bleed dark map, a glowing route
 * from the technician to the address, the vehicle drawn on the map, an arrival
 * card, and a bottom sheet with who is coming and how to reach them.
 *
 * Two cadences: the inline card refreshes every two minutes; the full-screen map
 * polls every fifteen seconds while it is open, which is what makes the car and
 * its ring feel live without a websocket.
 */
export function TechTracking({ bookingId }: { bookingId: string }) {
  const [data, setData] = useState<TrackingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // The same map is available as a link, which is how a customer forwards it to
  // whoever will actually be home when the technician arrives.
  const [shareState, setShareState] = useState<"idle" | "busy" | "copied" | "error">("idle");
  const shareLink = useCallback(async () => {
    setShareState("busy");
    try {
      const res = await staffFetch(`/api/bookings/${bookingId}/tracking-link`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.url) throw new Error(body.error || "Could not create the link");
      await navigator.clipboard?.writeText(body.url).catch(() => undefined);
      setShareState("copied");
      window.setTimeout(() => setShareState("idle"), 4000);
    } catch {
      setShareState("error");
      window.setTimeout(() => setShareState("idle"), 4000);
    }
  }, [bookingId]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/bookings/${bookingId}/tracking`, {
        headers: await authHeader(),
        cache: "no-store",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Tracking unavailable");
      }
      setData(await res.json());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tracking unavailable");
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const every = open ? MAP_POLL_MS : CARD_POLL_MS;
    const timer = window.setInterval(() => void load(), every);
    return () => window.clearInterval(timer);
  }, [load, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  const label = useMemo(
    () => data?.phaseLabel || phaseLabel(data?.phase, data?.status),
    [data]
  );

  // Declared before the early returns below: a hook after them would change the
  // hook order the moment a job goes from waiting to assigned.
  const countdown = useArrivalCountdown(data?.arrivalAt);

  if (loading && !data && !error) {
    return (
      <div className="flex items-center gap-3 rounded-3xl border border-white/10 bg-white/[0.03] px-5 py-4 text-xs font-bold uppercase tracking-widest text-foreground/50">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        Loading job status
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-3xl border border-amber-400/20 bg-amber-400/5 px-5 py-4 text-xs font-bold uppercase tracking-widest text-amber-300/80">
        {error}
      </div>
    );
  }

  if (!data) return null;

  if (data.waitingForTech) {
    return (
      <div className="rounded-3xl border border-amber-400/25 bg-amber-400/[0.06] p-5">
        <div className="flex items-start gap-3">
          <span className="mt-1 flex h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-amber-400" />
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-amber-300/80">
              Waiting for a technician
            </p>
            <h3 className="mt-1 text-lg font-black uppercase tracking-tight text-foreground">
              We are matching your install to a technician
            </h3>
            <p className="mt-1 text-xs text-foreground/55">
              Once one accepts, their name, live location and arrival time appear here.
              {data.appointment?.window ? ` Scheduled for ${data.appointment.window}.` : ""}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // The card shows the arrival time from its own 2-minute poll; only the map ticks.
  const eta = data.etaMinutes;
  const stale = data.fix?.stale ?? false;

  return (
    <>
      <div className="overflow-hidden rounded-3xl border border-primary/25 bg-primary/[0.06]">
        <div className="flex flex-wrap items-start justify-between gap-3 p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/20 text-sm font-black uppercase text-primary">
              {data.tech?.initials || <Car className="h-5 w-5" />}
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-primary/80">
                {label}
              </p>
              <h3 className="text-lg font-black uppercase leading-tight tracking-tight">
                {data.tech?.name || "Technician assigned"}
              </h3>
              <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                {data.tech?.mapId ? `Tech ${data.tech.mapId}` : "Mobile install crew"}
              </p>
            </div>
          </div>

          <div className="text-right">
            {data.arrived ? (
              <p className="text-sm font-black uppercase tracking-widest text-emerald-300">On site</p>
            ) : eta !== null ? (
              <>
                <p className="text-2xl font-black leading-none text-primary">{eta} min</p>
                <p className="text-[9px] font-bold uppercase tracking-widest text-foreground/45">
                  away · refreshed every 2 min
                </p>
              </>
            ) : (
              <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                Locating
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full items-center justify-between gap-2 border-t border-white/10 px-5 py-3 text-left transition-colors hover:bg-primary/10"
        >
          <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
            <Navigation className="h-3.5 w-3.5" />
            Track on live map
          </span>
          <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-foreground/40">
            <span
              className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-amber-400" : "animate-pulse bg-emerald-400"}`}
            />
            {stale ? "Last known" : "Live"} · {formatFixAge(data.fix?.updatedAt)}
          </span>
        </button>
        <button
          type="button"
          onClick={shareLink}
          disabled={shareState === "busy"}
          className="flex w-full items-center justify-between gap-2 border-t border-white/10 px-5 py-3 text-left transition-colors hover:bg-primary/10"
        >
          <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-foreground/60">
            <MessageSquare className="h-3.5 w-3.5" />
            Share the live map
          </span>
          <span className="text-[9px] font-bold uppercase tracking-widest text-foreground/40">
            {shareState === "busy"
              ? "Creating link"
              : shareState === "copied"
                ? "Link copied"
                : shareState === "error"
                  ? "Try again"
                  : "Copy link"}
          </span>
        </button>
      </div>

      {/* Portalled to <body>: a fixed overlay inside a transformed ancestor is
          positioned against that ancestor, which let the page show through. */}
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <TrackingScreen
            data={data}
            label={label}
            onClose={() => setOpen(false)}
            onRefresh={() => void load()}
          />,
          document.body
        )}
    </>
  );
}

/**
 * Counts down to the arrival time the server computed from the technician's
 * latest position. The API is polled every 15 s, but a number that only moves on
 * poll looks frozen; this ticks every second and is reset by each new payload.
 */
function useArrivalCountdown(arrivalAt: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [arrivalAt]);
  return secondsUntil(arrivalAt, now);
}

export function TrackingScreen({
  data,
  label,
  onClose,
  onRefresh,
  standalone = false,
  livePath,
}: {
  data: TrackingResponse;
  label: string;
  onClose: () => void;
  onRefresh: () => void;
  /** Public link view: no close button, the map is the whole page. */
  standalone?: boolean;
  /** Where the fast position loop reads from (token view vs signed-in view). */
  livePath?: string;
}) {
  const countdown = useArrivalCountdown(data.arrivalAt);
  const stale = data.fix?.stale ?? false;

  return (
    <div className="fixed inset-0 z-[9999] overflow-hidden bg-[#050d12] text-white">
      <LiveTrackMap data={data} livePath={livePath} />

      {/* Scrims keep the map readable under the floating cards. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-56 bg-gradient-to-b from-black/85 via-black/45 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/90 to-transparent" />

      {/* Destination card */}
      <div className="absolute inset-x-3 top-3 flex items-start gap-2">
        <div className="min-w-0 flex-1 rounded-3xl border border-white/10 bg-black/70 px-4 py-3 backdrop-blur-md">
          <p className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-white/45">
            <MapPin className="h-3 w-3 text-primary" />
            Installing at
          </p>
          <p className="mt-1 truncate text-sm font-black uppercase tracking-tight">
            {data.destination.label || "Your address"}
          </p>
          {data.appointment?.window && (
            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-white/40">
              Appointment {data.appointment.window}
            </p>
          )}
        </div>
        {!standalone && (
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/70 text-white/70 backdrop-blur-md transition-colors hover:text-primary"
            aria-label="Close tracking map"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Arrival card */}
      <div className="absolute right-3 top-24 rounded-3xl border border-white/10 bg-black/70 px-4 py-3 text-right backdrop-blur-md">
        <p className="text-[9px] font-black uppercase tracking-widest text-white/45">
          {data.arrived ? "Status" : "Arriving in"}
        </p>
        {data.arrived ? (
          <p className="text-xl font-black uppercase tracking-tight text-emerald-300">On site</p>
        ) : countdown !== null ? (
          <>
            <p className="text-3xl font-black leading-none text-primary">{formatCountdown(countdown)}</p>
            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-white/45">
              {data.distanceMiles?.toFixed(1) ?? "—"} mi away
            </p>
          </>
        ) : (
          <p className="text-xl font-black uppercase tracking-tight text-white/60">Locating</p>
        )}
      </div>

      {/* Status bubble */}
      <div className="absolute bottom-[calc(15rem+env(safe-area-inset-bottom))] left-3 flex items-center gap-2 rounded-2xl border border-white/10 bg-black/75 px-3 py-2 backdrop-blur-md">
        <Car className="h-4 w-4 text-primary" />
        <p className="text-[11px] font-bold leading-tight text-white/80">
          {data.arrived ? "Your technician is on site" : label}
        </p>
      </div>

      {/* Bottom sheet */}
      <div className="absolute inset-x-0 bottom-0 max-h-[72dvh] overflow-y-auto rounded-t-[2rem] border-t border-white/10 bg-[#0a141a] pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xl">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/20" />

        <div className="flex items-start justify-between gap-3 px-5 pt-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/20 text-sm font-black uppercase text-primary">
              {data.tech?.initials || <Car className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <p className="truncate text-base font-black uppercase leading-tight tracking-tight">
                {data.tech?.name || "Technician assigned"}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/45">
                {data.tech?.mapId ? `Tech ${data.tech.mapId}` : "Mobile install crew"}
                {data.vehicle?.label ? ` · ${data.vehicle.label}` : ""}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {data.contact.call && (
              <a
                href={data.contact.call}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90"
                aria-label="Call technician"
              >
                <Phone className="h-4 w-4" />
              </a>
            )}
            {data.contact.sms && (
              <a
                href={data.contact.sms}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-white/75 transition-colors hover:border-primary/50 hover:text-primary"
                aria-label="Text technician"
              >
                <MessageSquare className="h-4 w-4" />
              </a>
            )}
          </div>
        </div>

        {data.vehicle?.label && (
          <div className="mx-5 mt-3 flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2">
            <Car className="h-4 w-4 text-primary" />
            <p className="text-[10px] font-bold uppercase tracking-widest text-white/60">
              {data.vehicle.label}
              {data.vehicle.type ? ` · ${data.vehicle.type}` : ""}
            </p>
          </div>
        )}

        <div className="mx-5 mt-3 grid grid-cols-3 gap-2 border-t border-white/10 pt-3">
          <div>
            <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Arriving</p>
            <p className="text-xs font-black uppercase text-white/85">
              {data.arrived ? "On site" : countdown !== null ? formatCountdown(countdown) : "—"}
            </p>
          </div>
          <div>
            <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Distance</p>
            <p className="text-xs font-black uppercase text-white/85">
              {data.distanceMiles !== null ? `${data.distanceMiles.toFixed(1)} mi` : "—"}
            </p>
          </div>
          <div>
            <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Vehicle</p>
            <p className="truncate text-xs font-black uppercase text-white/85">
              {data.vehicle?.label || "—"}
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between px-5">
          <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-white/35">
            <span
              className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-amber-400" : "animate-pulse bg-emerald-400"}`}
            />
            {stale ? "Last known position" : "Live"} · {formatFixAge(data.fix?.updatedAt)} · refreshes every 4s
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-white/45 transition-colors hover:text-primary"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Full-bleed 2D map.
 *
 * Drawn layers, in order: the arrival fence at the address, a ring that travels
 * with the technician, a glowing route between them, then two markers — a
 * vehicle rotated to its heading and a pin on the destination.
 */
function LiveTrackMap({ data, livePath }: { data: TrackingResponse; livePath?: string }) {
  // One-second position feed for the map only. The overlay's own data keeps its
  // slower cadence, so opening the map does not speed up the rest of the page.
  const liveFix = useLiveFix(data.bookingId, Boolean(MAPBOX_TOKEN), livePath);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const techMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const techElRef = useRef<HTMLDivElement | null>(null);
  const destMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const fittedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!MAPBOX_TOKEN || !containerRef.current) return;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    const brand = brandColor();

    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: "mapbox://styles/mapbox/dark-v11",
      center: [data.destination.longitude ?? -104.99, data.destination.latitude ?? 39.74],
      zoom: 12.5,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
      logoPosition: "bottom-left",
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    mapRef.current = map;
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    map.on("load", () => {
      const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

      map.addSource("arrival-zone", { type: "geojson", data: empty });
      map.addLayer({
        id: "arrival-zone-fill",
        type: "fill",
        source: "arrival-zone",
        paint: { "fill-color": brand, "fill-opacity": 0.08 },
      });
      map.addLayer({
        id: "arrival-zone-line",
        type: "line",
        source: "arrival-zone",
        paint: { "line-color": brand, "line-width": 1.25, "line-dasharray": [2, 2], "line-opacity": 0.7 },
      });

      map.addSource("tech-zone", { type: "geojson", data: empty });
      map.addLayer({
        id: "tech-zone-fill",
        type: "fill",
        source: "tech-zone",
        paint: { "fill-color": brand, "fill-opacity": 0.07 },
      });
      map.addLayer({
        id: "tech-zone-line",
        type: "line",
        source: "tech-zone",
        paint: { "line-color": brand, "line-width": 1.25, "line-opacity": 0.55 },
      });

      map.addSource("route", { type: "geojson", data: empty });
      // Two passes: a wide blurred underlay reads as the glow in the mock, and a
      // crisp dashed top line shows the direction of travel.
      map.addLayer({
        id: "route-glow",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": brand, "line-width": 12, "line-blur": 10, "line-opacity": 0.5 },
      });
      map.addLayer({
        id: "route-line",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": brand, "line-width": 3, "line-opacity": 0.95 },
      });

      setReady(true);
    });

    map.on("error", () => setMapError("Map tiles could not load"));

    return () => {
      techMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      techMarkerRef.current = null;
      techElRef.current = null;
      destMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const brand = brandColor();
    const { destination } = data;
    const fix = liveFix ?? data.fix;
    const hasDest = destination.latitude !== null && destination.longitude !== null;

    if (hasDest) {
      (map.getSource("arrival-zone") as mapboxgl.GeoJSONSource | undefined)?.setData(
        circlePolygon(destination.longitude!, destination.latitude!, ARRIVAL_RADIUS_MILES)
      );

      if (!destMarkerRef.current) {
        const el = document.createElement("div");
        el.style.cssText = `width:38px;height:38px;border-radius:9999px;background:${brand};color:#04121f;display:flex;align-items:center;justify-content:center;font-weight:900;box-shadow:0 0 0 8px ${brand}22,0 6px 18px rgba(0,0,0,.55)`;
        el.innerHTML =
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 21h18"/><path d="M6 21V9l6-5 6 5v12"/></svg>';
        destMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: "center" })
          .setLngLat([destination.longitude!, destination.latitude!])
          .addTo(map);
      } else {
        destMarkerRef.current.setLngLat([destination.longitude!, destination.latitude!]);
      }
    }

    if (fix) {
      (map.getSource("tech-zone") as mapboxgl.GeoJSONSource | undefined)?.setData(
        circlePolygon(fix.longitude, fix.latitude, TECH_RING_RADIUS_MILES)
      );

      if (hasDest) {
        // The routed geometry when routing answered, otherwise a straight line
        // between the tech and the address.
        // The routed polyline is drawn from where it was calculated. Once the map
        // follows a live fix, the line runs from the current position so the
        // marker never floats away from its own route.
        const routedGeometry = liveFix ? null : data.route?.geometry;
        const coordinates: [number, number][] =
          routedGeometry && routedGeometry.length > 1
            ? routedGeometry
            : [
                [fix.longitude, fix.latitude],
                [destination.longitude!, destination.latitude!],
              ];
        (map.getSource("route") as mapboxgl.GeoJSONSource | undefined)?.setData({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates },
        });
      }

      if (!techMarkerRef.current) {
        const el = document.createElement("div");
        el.style.cssText =
          "width:46px;height:46px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 0 10px rgba(56,189,248,.75))";
        el.innerHTML = `
          <svg width="46" height="46" viewBox="0 0 48 48" fill="none">
            <circle cx="24" cy="24" r="22" fill="${brand}" fill-opacity="0.14"/>
            <rect x="15" y="10" width="18" height="28" rx="6" fill="${brand}" />
            <rect x="18" y="14" width="12" height="7" rx="2" fill="#04121f" fill-opacity="0.8"/>
            <rect x="18" y="27" width="12" height="6" rx="2" fill="#04121f" fill-opacity="0.5"/>
          </svg>`;
        techElRef.current = el;
        techMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: "center", rotationAlignment: "map" })
          .setLngLat([fix.longitude, fix.latitude])
          .addTo(map);
      } else {
        slideMarker(techMarkerRef.current, [fix.longitude, fix.latitude]);
      }

      // Point the car the way it is actually heading.
      if (techElRef.current) {
        const heading = Number(fix.heading);
        techElRef.current.style.transform = Number.isFinite(heading)
          ? `rotate(${heading}deg)`
          : "rotate(0deg)";
        techElRef.current.style.transition = "transform 600ms ease";
      }
    }

    if (!fittedRef.current && hasDest && fix) {
      const bounds = new mapboxgl.LngLatBounds(
        [destination.longitude!, destination.latitude!],
        [destination.longitude!, destination.latitude!]
      );
      bounds.extend([fix.longitude, fix.latitude]);
      map.fitBounds(bounds, { padding: { top: 150, bottom: 260, left: 60, right: 60 }, maxZoom: 14.5, duration: 0 });
      fittedRef.current = true;
    }
  }, [data, ready, liveFix]);

  if (!MAPBOX_TOKEN) {
    const { destination, fix } = data;
    const mapsHref =
      destination.latitude !== null && destination.longitude !== null
        ? `https://www.google.com/maps/dir/?api=1&destination=${destination.latitude},${destination.longitude}`
        : "https://www.google.com/maps";
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#050d12] p-8 text-center">
        <MapPin className="h-7 w-7 text-primary" />
        <p className="text-[11px] font-black uppercase tracking-widest text-white/60">
          Map tiles are not configured
        </p>
        <p className="max-w-xs text-[11px] leading-relaxed text-white/40">
          {destination.label || "Your address"}
          {fix
            ? ` · technician last seen ${formatFixAge(data.fix?.updatedAt)}${
                data.distanceMiles !== null ? ` · ${data.distanceMiles.toFixed(1)} mi away` : ""
              }`
            : " · waiting for the technician's first position"}
        </p>
        <a
          href={mapsHref}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-[10px] font-black uppercase tracking-widest text-primary-foreground"
        >
          <Navigation className="h-3.5 w-3.5" />
          Open in Maps
        </a>
      </div>
    );
  }

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" />

      <div className="absolute right-3 bottom-[calc(16rem+env(safe-area-inset-bottom))] flex flex-col gap-2">
        <MapControl
          label="Recenter"
          onClick={() => {
            const map = mapRef.current;
            const { destination, fix } = data;
            if (!map) return;
            if (destination.latitude !== null && destination.longitude !== null && fix) {
              const bounds = new mapboxgl.LngLatBounds(
                [destination.longitude, destination.latitude],
                [destination.longitude, destination.latitude]
              );
              bounds.extend([fix.longitude, fix.latitude]);
              map.fitBounds(bounds, {
                padding: { top: 150, bottom: 260, left: 60, right: 60 },
                maxZoom: 14.5,
                duration: 600,
              });
            } else if (destination.latitude !== null && destination.longitude !== null) {
              map.easeTo({ center: [destination.longitude, destination.latitude], zoom: 14, duration: 600 });
            }
          }}
        >
          <Navigation className="h-4 w-4" />
        </MapControl>
        <MapControl label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>
          <Plus className="h-4 w-4" />
        </MapControl>
        <MapControl label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>
          <Minus className="h-4 w-4" />
        </MapControl>
      </div>

      <div className="pointer-events-none absolute left-3 bottom-[calc(16rem+env(safe-area-inset-bottom))] rounded-xl border border-white/10 bg-black/70 px-2.5 py-1.5 text-[8px] font-black uppercase tracking-widest text-white/50 backdrop-blur">
        2D · arrival zone {ARRIVAL_RADIUS_MILES} mi
      </div>

      {mapError && (
        <p className="absolute bottom-[calc(16rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 rounded-lg bg-background/80 px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-amber-300">
          {mapError}
        </p>
      )}
    </div>
  );
}

function MapControl({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/70 text-foreground/70 backdrop-blur-md transition-colors hover:border-primary/50 hover:text-primary"
    >
      {children}
    </button>
  );
}
