"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import {
  Car,
  ChevronDown,
  Loader2,
  MapPin,
  MessageSquare,
  Minus,
  Navigation,
  Phone,
  Plus,
  RefreshCw,
  Share2,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { staffFetch } from "@/lib/staff-fetch";
import { LIVE_FIX_POLL_MS, useLiveFix } from "@/lib/use-live-fix";
import { slideMarker } from "@/lib/map-slide";
import { drivenGeometry, milesAlongRoute, pointAlongRoute, routeProgress } from "@/lib/route-plan";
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

/** How long the car takes to travel the distance between two fixes. */
const ROUTE_SLIDE_MS = 3_600;

/** Satisfies the library's required-token check for a non-Mapbox raster style. */
const PLACEHOLDER_TOKEN = "pk.no-mapbox-token";

/**
 * Raster basemap used when no Mapbox key is configured, crushed toward dark so
 * the brand route and the vehicle stay the brightest things on the map and the
 * screen still reads like the branded style rather than a "map not configured"
 * dead end.
 */
function fallbackStyle(): mapboxgl.StyleSpecification {
  return {
    version: 8,
    sources: {
      basemap: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 19,
        attribution: "© OpenStreetMap contributors",
      },
    },
    layers: [
      {
        id: "basemap",
        type: "raster",
        source: "basemap",
        paint: {
          "raster-saturation": -0.7,
          "raster-brightness-min": 0.04,
          "raster-brightness-max": 0.42,
          "raster-contrast": 0.2,
        },
      },
    ],
  };
}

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

  const label = useMemo(() => {
    const base = data?.phaseLabel || phaseLabel(data?.phase, data?.status);
    if (!data?.arrived) return base;
    // Arrival can come from the geofence while the stored phase is still
    // "en_route". The caption must then agree with the "On site" beside it
    // instead of reading "Technician on the way" next to it.
    const arrivedPhases = ["arrived", "in_progress", "completed"];
    return arrivedPhases.includes(String(data.phase)) ? base : "Technician has arrived";
  }, [data]);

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

  // The card shows the arrival time from its own poll; only the map ticks faster.
  const eta = data.etaMinutes;
  // What the current traffic adds on top of the free-flowing drive, so the
  // number above reads as a real estimate rather than a clean-lab figure.
  const trafficMinutes = Math.max(0, Math.round((data.route?.trafficDelaySeconds ?? 0) / 60));
  const stale = data.fix?.stale ?? false;
  // A straight-line fallback is not a road route, so its number is marked as the
  // rough figure it is instead of posing as a routed ETA.
  const approximate = data.route?.source === "straight";
  const cardCadenceMinutes = Math.max(1, Math.round(CARD_POLL_MS / 60_000));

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
                <p className="text-2xl font-black leading-none text-primary">
                  {approximate ? `~${eta}` : eta} min
                </p>
                <p className="text-[9px] font-bold uppercase tracking-widest text-foreground/45">
                  away · refreshed every {cardCadenceMinutes} min
                </p>
                {trafficMinutes > 0 && (
                  <p className="text-[9px] font-bold uppercase tracking-widest text-amber-300/80">
                    +{trafficMinutes} min traffic
                  </p>
                )}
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
  const approximate = data.route?.source === "straight";
  const trafficMinutes = Math.max(0, Math.round((data.route?.trafficDelaySeconds ?? 0) / 60));
  const mapCadenceSeconds = Math.max(1, Math.round(LIVE_FIX_POLL_MS / 1_000));
  // "~" only on a real count: "~Arriving now" would read as a bug.
  const countdownLabel =
    approximate && countdown !== null && countdown > 60
      ? `~${formatCountdown(countdown)}`
      : formatCountdown(countdown);
  const [shared, setShared] = useState(false);
  const destination = data.destination;
  const mapsHref =
    destination.latitude !== null && destination.longitude !== null
      ? `https://www.google.com/maps/dir/?api=1&destination=${destination.latitude},${destination.longitude}`
      : "https://www.google.com/maps";

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShared(true);
      window.setTimeout(() => setShared(false), 2500);
    } catch {
      /* clipboard blocked: the address bar still holds the link */
    }
  };

  return (
    <div className="fixed inset-0 z-[9999] overflow-hidden bg-[#050d12] text-white">
      <LiveTrackMap data={data} livePath={livePath} />

      {/* Scrims keep the map readable under the floating cards. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-black/90 via-black/50 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-black/95 to-transparent" />

      {/* Destination bar */}
      <div className="absolute inset-x-3 top-3 flex items-start gap-2">
        <a
          href={mapsHref}
          target="_blank"
          rel="noreferrer"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-3xl border border-white/10 bg-black/70 px-4 py-3 backdrop-blur-md transition-colors hover:border-primary/40"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <MapPin className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[9px] font-black uppercase tracking-widest text-white/45">
              Installing at
            </span>
            <span className="mt-0.5 block truncate text-sm font-black uppercase tracking-tight">
              {destination.label || "Your address"}
            </span>
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-white/35" />
        </a>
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
      <div className="absolute right-3 top-[6.75rem] rounded-3xl border border-white/10 bg-black/70 px-4 py-3 text-right backdrop-blur-md">
        <p className="text-[9px] font-black uppercase tracking-widest text-white/45">
          {data.arrived ? "Status" : "Arriving in"}
        </p>
        {data.arrived ? (
          <p className="text-2xl font-black uppercase leading-none tracking-tight text-emerald-300">On site</p>
        ) : countdown !== null ? (
          <>
            <p className="text-[2rem] font-black leading-none text-primary">{countdownLabel}</p>
            <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-white/45">
              {data.distanceMiles !== null ? `${data.distanceMiles.toFixed(1)} mi away` : "measuring"}
              {trafficMinutes > 0 ? ` · +${trafficMinutes} min traffic` : ""}
            </p>
          </>
        ) : (
          <p className="text-xl font-black uppercase leading-none tracking-tight text-white/60">Locating</p>
        )}
      </div>

      {/* Status bubble */}
      <div className="absolute bottom-[calc(56dvh+1rem)] left-3 flex items-center gap-2.5 rounded-2xl border border-white/10 bg-black/75 px-3 py-2 backdrop-blur-md">
        <Car className="h-4 w-4 shrink-0 text-primary" />
        <p className="max-w-[9rem] text-[11px] font-bold leading-snug text-white/80">
          {data.arrived ? "Your technician is on site" : label}
        </p>
      </div>

      {/* Bottom sheet */}
      <div className="absolute inset-x-0 bottom-0 max-h-[76dvh] overflow-y-auto rounded-t-[2rem] border-t border-white/10 bg-[#0a141a] pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xl">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/20" />

        {/* Who is coming, and how to reach them */}
        <div className="flex items-center justify-between gap-3 px-5 pt-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary/20 text-sm font-black uppercase text-primary">
              {data.tech?.initials || <Car className="h-5 w-5" />}
            </div>
            <div className="min-w-0">
              <p className="truncate text-base font-black uppercase leading-tight tracking-tight">
                {data.tech?.name || "Technician assigned"}
              </p>
              <p className="truncate text-[10px] font-bold uppercase tracking-widest text-white/45">
                {data.vehicle?.label || "Mobile install crew"}
                {data.vehicle?.type ? ` · ${data.vehicle.type}` : ""}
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
                aria-label="Message technician"
              >
                <MessageSquare className="h-4 w-4" />
              </a>
            )}
          </div>
        </div>

        {/* Vehicle strip */}
        <div className="mx-5 mt-3 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
          <Car className="h-5 w-5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="truncate text-[11px] font-black uppercase tracking-wide text-white/85">
              {data.vehicle?.label || "Vehicle on file"}
            </p>
            <p className="text-[9px] font-bold uppercase tracking-widest text-white/40">
              {data.job?.service || "Mobile installation"}
              {data.vehicle?.type ? ` · ${data.vehicle.type}` : ""}
            </p>
          </div>
        </div>

        {/* The three numbers a waiting customer checks */}
        <div className="mx-5 mt-3 flex divide-x divide-white/10 border-y border-white/10 py-2.5">
          <div className="min-w-0 flex-1 pr-2">
            <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Appointment</p>
            <p className="truncate text-[11px] font-black uppercase text-white/85">
              {data.appointment?.window || "Confirmed"}
            </p>
          </div>
          <div className="min-w-0 flex-1 px-2">
            <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Arriving</p>
            <p className="truncate text-[11px] font-black uppercase text-white/85">
              {data.arrived ? "On site" : countdown !== null ? countdownLabel : "—"}
            </p>
          </div>
          <div className="min-w-0 flex-1 pl-2">
            <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Distance</p>
            <p className="truncate text-[11px] font-black uppercase text-white/85">
              {data.distanceMiles !== null ? `${data.distanceMiles.toFixed(1)} mi` : "—"}
            </p>
          </div>
        </div>

        {/* Job details */}
        <div className="mx-5 mt-3 space-y-1 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
          <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Job details</p>
          <JobDetail label="Service" value={data.job?.service || "Mobile installation"} />
          <JobDetail label="Job no." value={data.job?.number ? `#${data.job.number}` : "—"} />
        </div>

        {/* Actions */}
        <div className="mx-5 mt-3 grid grid-cols-2 gap-2">
          <a
            href={mapsHref}
            target="_blank"
            rel="noreferrer"
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-white/12 text-[10px] font-black uppercase tracking-widest text-white/75 transition-colors hover:border-primary/50 hover:text-primary"
          >
            <Navigation className="h-3.5 w-3.5" />
            Open in maps
          </a>
          <button
            type="button"
            onClick={share}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-primary text-[10px] font-black uppercase tracking-widest text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Share2 className="h-3.5 w-3.5" />
            {shared ? "Link copied" : "Share live map"}
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between px-5">
          <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-white/35">
            <span
              className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-amber-400" : "animate-pulse bg-emerald-400"}`}
            />
            {stale ? "Last known position" : "Live"} · {formatFixAge(data.fix?.updatedAt)} · refreshes every {mapCadenceSeconds}s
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
  /** Distance along the drawn route the car has been animated to. */
  const followRef = useRef<{ key: string; miles: number } | null>(null);
  const animRef = useRef<number | null>(null);
  const destMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const fittedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    // Mapbox GL refuses to construct without a token even for a plain raster
    // style, so a placeholder is set when the branded tiles are not configured.
    mapboxgl.accessToken = MAPBOX_TOKEN || PLACEHOLDER_TOKEN;
    const brand = brandColor();

    const map = new mapboxgl.Map({
      container: containerRef.current,
      // Branded dark tiles when the key is present; otherwise a plain raster
      // basemap so a customer still sees the car, the route and the address
      // instead of a dead "map not configured" panel.
      style: MAPBOX_TOKEN ? "mapbox://styles/mapbox/dark-v11" : fallbackStyle(),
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

      // The stretch already driven, drawn dim on top of the plan so the customer
      // can see progress along the route they were given rather than a line that
      // is redrawn from the car each time it moves.
      map.addSource("route-driven", { type: "geojson", data: empty });
      map.addLayer({
        id: "route-driven-line",
        type: "line",
        source: "route-driven",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#94a3b8", "line-width": 3, "line-opacity": 0.45 },
      });

      // The Mapbox badge belongs to Mapbox tiles; on the raster fallback it
      // would credit the wrong provider and cover our own credit line.
      if (!MAPBOX_TOKEN) {
        containerRef.current
          ?.querySelectorAll(".mapboxgl-ctrl-logo, .mapboxgl-ctrl-attrib")
          .forEach((node) => node.remove());
      }

      setReady(true);
    });

    // A single missing tile is normal (edge of the world, a hiccup); only say
    // the basemap failed when errors keep coming.
    let tileErrors = 0;
    map.on("error", () => {
      tileErrors += 1;
      if (tileErrors >= 6) setMapError("Map tiles could not load");
    });

    return () => {
      techMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      techMarkerRef.current = null;
      destMarkerRef.current = null;
      if (animRef.current !== null) cancelAnimationFrame(animRef.current);
      animRef.current = null;
      followRef.current = null;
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
        // The route dispatch handed the technician is the line on screen: it is
        // frozen on the job, so it stays put while the car moves along it. Only a
        // job with no plan on file falls back to a straight line from the car.
        const planned = data.route?.geometry;
        const coordinates: [number, number][] =
          planned && planned.length > 1
            ? planned
            : [
                [fix.longitude, fix.latitude],
                [destination.longitude!, destination.latitude!],
              ];
        (map.getSource("route") as mapboxgl.GeoJSONSource | undefined)?.setData({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates },
        });

        const driven = drivenGeometry(planned, routeProgress(planned, fix));
        (map.getSource("route-driven") as mapboxgl.GeoJSONSource | undefined)?.setData(
          driven && driven.length > 1
            ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: driven } }
            : { type: "FeatureCollection", features: [] }
        );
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
        // The marker API owns the element's transform: it positions the icon and,
        // with rotationAlignment "map", turns it too. The heading goes through
        // `rotation` so the two never overwrite each other — writing the
        // transform by hand is what froze the car at its first fix.
        techMarkerRef.current = new mapboxgl.Marker({
          element: el,
          anchor: "center",
          rotationAlignment: "map",
          rotation: Number(fix.heading) || 0,
        })
          .setLngLat([fix.longitude, fix.latitude])
          .addTo(map);
      }

      // The technician drives the line the customer was shown, not the straight
      // chord between two GPS fixes. The fix is projected onto the route and the
      // car travels along the route's own geometry, so it takes the corners the
      // crew was given instead of cutting across blocks. A job with no route
      // geometry still moves, straight from fix to fix.
      const routeLine = data.route?.geometry && data.route.geometry.length > 1 ? data.route.geometry : null;
      const target = routeLine ? milesAlongRoute(routeLine, fix) : null;

      if (routeLine && target !== null) {
        const key = `${routeLine.length}:${routeLine[0][0]},${routeLine[0][1]}`;
        const previous = followRef.current?.key === key ? followRef.current.miles : null;
        const from = previous ?? target;

        if (animRef.current !== null) cancelAnimationFrame(animRef.current);
        const startedAt = performance.now();
        const stepFrame = (now: number) => {
          const t = Math.min((now - startedAt) / ROUTE_SLIDE_MS, 1);
          const at = from + (target - from) * t;
          const next = pointAlongRoute(routeLine, at);
          if (next && techMarkerRef.current) {
            techMarkerRef.current.setLngLat(next.point);
            techMarkerRef.current.setRotation(next.bearing);
          }
          animRef.current = t < 1 ? requestAnimationFrame(stepFrame) : null;
        };
        animRef.current = requestAnimationFrame(stepFrame);
        followRef.current = { key, miles: target };
      } else if (techMarkerRef.current) {
        slideMarker(techMarkerRef.current, [fix.longitude, fix.latitude]);
        techMarkerRef.current.setRotation(Number(fix.heading) || 0);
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
    } else if (fix) {
      // Keep the car in frame. The map fits once when it opens, so a technician
      // still a few miles out would otherwise drive straight off the screen and
      // the customer would be watching an empty map. It only refits when the
      // car leaves the view, so a reader who pans around keeps their view while
      // the technician stays visible.
      const point = map.project([fix.longitude, fix.latitude]);
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      const margin = 60;
      if (point.x < margin || point.y < margin || point.x > width - margin || point.y > height - margin) {
        const bounds = new mapboxgl.LngLatBounds(
          [fix.longitude, fix.latitude],
          [fix.longitude, fix.latitude]
        );
        if (hasDest) bounds.extend([destination.longitude!, destination.latitude!]);
        map.fitBounds(bounds, {
          padding: { top: 150, bottom: 260, left: 60, right: 60 },
          maxZoom: 14.5,
          duration: 600,
        });
      }
    }
  }, [data, ready, liveFix]);

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" />

      <div className="absolute right-3 top-[15.5rem] flex flex-col gap-2">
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

      <div className="pointer-events-none absolute left-3 bottom-[calc(56dvh+4.25rem)] rounded-xl border border-white/10 bg-black/70 px-2.5 py-1.5 text-[8px] font-black uppercase tracking-widest text-white/50 backdrop-blur">
        2D · arrival zone {ARRIVAL_RADIUS_MILES} mi
        {MAPBOX_TOKEN ? "" : " · © OpenStreetMap"}
      </div>

      {mapError && (
        <p className="absolute bottom-[calc(56dvh+1rem)] left-1/2 -translate-x-1/2 rounded-lg bg-background/80 px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-amber-300">
          {mapError}
        </p>
      )}
    </div>
  );
}

function JobDetail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[10px] font-bold uppercase tracking-widest text-white/40">{label}</span>
      <span className="truncate text-[11px] font-black uppercase text-white/85">{value}</span>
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
      className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/70 text-white/75 backdrop-blur-md transition-colors hover:border-primary/50 hover:text-primary"
    >
      {children}
    </button>
  );
}
