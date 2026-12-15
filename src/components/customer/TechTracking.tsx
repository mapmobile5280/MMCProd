"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import {
  AlertTriangle,
  CalendarDays,
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  MessageSquare,
  Navigation,
  RefreshCw,
  Share2,
  Sparkles,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { staffFetch } from "@/lib/staff-fetch";
import { createCar3DLayer, type Car3DLayer } from "@/lib/car3d-layer";
import { LIVE_FIX_POLL_MS, useLiveFix } from "@/lib/use-live-fix";
import { slideMarker } from "@/lib/map-slide";
import {
  MAP_BRAND,
  ROUTE_BLUE,
  ROUTE_BLUE_HALO,
  ROUTE_CORE,
  SIMPLE_MAP_CONFIG,
  SIMPLE_MAP_STYLE,
} from "@/lib/map-style";
import { routeMiles, routeProgress } from "@/lib/route-plan";
import { TechProfileSheet } from "@/components/customer/TechProfileSheet";
import { InternetCallButton } from "@/components/InternetCall";
import { WalkieTalkie } from "@/components/WalkieTalkie";
import { DevGeoJoystick } from "@/components/customer/DevGeoJoystick";
import {
  ARRIVAL_RADIUS_MILES,
  CARD_POLL_MS,
  MAP_POLL_MS,
  distanceMiles,
  formatCountdown,
  formatFixAge,
  phaseLabel,
  secondsUntil,
  travelEstimate,
  type TrackingPayload,
} from "@/lib/tech-tracking";

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || "";
/** The server refuses the walkie-talkie once a job is in these states. */
const CLOSED_STATUSES = ["completed", "cancelled"];

/** Inside this many miles of the address the camera rides with the car. */
const CLOSE_TO_DESTINATION_MILES = 0.35;
/** Show both ends together when the destination is this close, like the reference. */
const DESTINATION_FIT_MILES = 1.2;
/** The street-level follow once the technician is nearly there. */
const FOLLOW_ZOOM = 16.2;
/** While still far away, stay zoomed in around the car instead of a city view. */
const TRIP_FOLLOW_ZOOM = 16.0;
/** The live map never loads more than the route plus this radius around it. */
const TRACK_RADIUS_MILES = 0.3;
/** Never wider than this when fitting the trip, so streets stay readable. */
const TRIP_MAX_ZOOM = 16.2;
/** Tilted like the ride-hailing reference; the toggle flattens it to 2D. */
const MAP_PITCH = 52;

/** Satisfies the library's required-token check for a non-Mapbox raster style. */
const PLACEHOLDER_TOKEN = "pk.no-mapbox-token";

/**
 * Raster basemap used when no Mapbox key is configured, crushed toward dark so
 * the brand route and the vehicle stay the brightest things on the map.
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

/** The tracking map is always dark, so use the bright brand cyan for car and pin. */
function brandColor() {
  return MAP_BRAND;
}

/**
 * The map is limited to the current route plus a 0.3 mile margin, so the live
 * view loads only the streets the customer needs, not the whole city.
 */
function trackingBounds(points: [number, number][]): mapboxgl.LngLatBounds | null {
  if (points.length === 0) return null;
  const bounds = new mapboxgl.LngLatBounds(points[0], points[0]);
  for (const point of points) bounds.extend(point);
  const southWest = bounds.getSouthWest();
  const northEast = bounds.getNorthEast();
  const latPad = TRACK_RADIUS_MILES / 69;
  const midLat = (southWest.lat + northEast.lat) / 2;
  const lngPad = TRACK_RADIUS_MILES / (69 * Math.max(0.2, Math.cos((midLat * Math.PI) / 180)));
  return new mapboxgl.LngLatBounds(
    [southWest.lng - lngPad, southWest.lat - latPad],
    [northEast.lng + lngPad, northEast.lat + latPad]
  );
}

type TrackingResponse = TrackingPayload & { phaseLabel?: string };

/** What the route's source lets the UI claim about its own number. */
function routeFlags(source: string | undefined) {
  return {
    /** A traffic-aware router priced this drive, so it is not an estimate. */
    trafficAware: source === "mapbox",
    /** A straight line is not a road, so its minutes are marked rough. */
    approximate: source === "straight",
  };
}

async function authHeader(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
}

/**
 * The customer's live view of an installation on its way.
 *
 * Layout follows the ride-hailing pattern: full-bleed dark 3D map, a glowing
 * route from the technician to the address, a 3D vehicle drawn on the map, an
 * arrival card, and a bottom sheet with who is coming and how to reach them.
 *
 * Two cadences: the inline card refreshes every two minutes; the full-screen map
 * polls every few seconds while it is open, which is what makes the car and
 * its route feel live without a websocket.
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
    // The server decides what the tracking state is: scheduled before the drive,
    // on the way while live, paused on a stall, arrived on site.
    return data?.tracking?.label || data?.phaseLabel || phaseLabel(data?.phase, data?.status);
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

  // Tracking is only available while the technician is deployed on the drive.
  // Before that, after arrival, or when the drive has stalled, show a plain
  // status card instead of a map button or a countdown that cannot be trusted.
  const trackingState = data.tracking?.state ?? "live";
  if (trackingState !== "live") {
    return (
      <>
        <TrackingNoticeCard data={data} label={label} />
        {/* Keep an already-open map mounted: TrackingScreen turns itself into
            the status/error screen instead of the overlay vanishing mid-drive. */}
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

  // The card shows the arrival time from its own poll; only the map ticks faster.
  const eta = data.etaMinutes;
  // Traffic picks the route and prices the drive; it is never drawn. The only
  // thing the customer sees is whether the number is traffic-aware.
  const { trafficAware, approximate } = routeFlags(data.route?.source);
  const stale = data.fix?.stale ?? false;
  const cardCadenceLabel =
    CARD_POLL_MS < 60_000 ? `${Math.round(CARD_POLL_MS / 1_000)} sec` : `${Math.max(1, Math.round(CARD_POLL_MS / 60_000))} min`;
  const tick = countdown !== null ? formatCountdown(countdown) : null;
  const arrivalText =
    data.arrived ? "On site" : tick && approximate && countdown !== null && countdown > 60 ? `~${tick}` : tick || "Locating";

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
                  {trafficAware ? `away · refreshed every ${cardCadenceLabel}` : "estimate · no live traffic"}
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
        <p className="border-t border-white/10 px-5 py-2 text-[9px] font-bold uppercase tracking-widest text-foreground/35">
          Arriving in {arrivalText}
        </p>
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

/** Inline card for a job that is not in a live drive: scheduled, arrived or stalled. */
function TrackingNoticeCard({ data, label }: { data: TrackingResponse; label: string }) {
  const tracking = data.tracking;
  const state = tracking?.state ?? "scheduled";
  const stalled = state === "stalled";
  const arrived = state === "arrived";
  const closed = state === "closed";
  const tone = stalled
    ? "border-red-400/35 bg-red-400/[0.07]"
    : arrived
      ? "border-emerald-400/25 bg-emerald-400/[0.05]"
      : "border-white/10 bg-white/[0.03]";
  const iconTone = stalled
    ? "bg-red-400/15 text-red-300"
    : arrived
      ? "bg-emerald-400/15 text-emerald-300"
      : "bg-primary/15 text-primary";
  const body = stalled
    ? tracking?.error || "Live tracking paused because the vehicle stopped moving."
    : arrived
      ? `${tracking?.label || "Technician has arrived"}. Live tracking has ended.`
      : closed
        ? `${tracking?.label || "This job is closed"}.`
        : "Live tracking opens when your technician heads your way.";

  return (
    <div className={`dark-surface overflow-hidden rounded-3xl border ${tone}`}>
      <div className="flex items-start gap-3 p-5">
        <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${iconTone}`}>
          {stalled ? (
            <AlertTriangle className="h-5 w-5" />
          ) : arrived ? (
            <CheckCircle2 className="h-5 w-5" />
          ) : (
            <CalendarDays className="h-5 w-5" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p
            className={`text-[10px] font-black uppercase tracking-widest ${
              stalled ? "text-red-300/85" : arrived ? "text-emerald-300/85" : "text-primary/80"
            }`}
          >
            {stalled ? "Live tracking paused" : arrived ? "On site" : label}
          </p>
          <h3 className="truncate text-lg font-black uppercase leading-tight tracking-tight">
            {data.tech?.name || "Technician assigned"}
          </h3>
          <p className="mt-1 text-xs text-foreground/55">{body}</p>
          {!stalled && !closed && data.appointment?.window && (
            <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
              Appointment {data.appointment.day ? `· ${data.appointment.day} · ` : "· "}
              {data.appointment.window}
            </p>
          )}
          {stalled && data.destination?.label && (
            <p className="mt-1 truncate text-[10px] font-bold uppercase tracking-widest text-foreground/40">
              {data.destination.label}
            </p>
          )}
        </div>
      </div>
      {stalled && data.tech && (
        <InternetCallButton
          bookingId={data.bookingId}
          peerLabel={data.tech.name || "your technician"}
          label="Internet call technician"
          className="flex w-full items-center justify-center gap-2 border-t border-white/10 px-5 py-3 text-[10px] font-black uppercase tracking-widest text-red-200 transition-colors hover:bg-red-400/10"
        />
      )}
    </div>
  );
}

/**
 * Full-screen state for a job with no live drive: scheduled, arrived, closed or
 * stalled after the two-minute no-movement error. No map and no countdown.
 */
function TrackingStatusScreen({
  data,
  standalone,
  callPath,
  onClose,
  onRefresh,
}: {
  data: TrackingResponse;
  standalone: boolean;
  callPath?: string;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const tracking = data.tracking;
  const state = tracking?.state ?? "scheduled";
  const stalled = state === "stalled";
  const arrived = state === "arrived";
  const closed = state === "closed";
  const title = stalled
    ? "Live tracking paused"
    : tracking?.label || (arrived ? "Technician has arrived" : "Scheduled");
  const description = stalled
    ? tracking?.error || "Live tracking paused because the vehicle stopped moving."
    : arrived
      ? "Your technician is on site. Live tracking has ended."
      : closed
        ? "This job is no longer live."
        : "Live tracking opens when your technician heads your way.";
  const tone = stalled
    ? "border-red-400/35 bg-red-400/10 text-red-300"
    : arrived
      ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
      : "border-primary/25 bg-primary/10 text-primary";

  return (
    <div className="dark-surface fixed inset-0 z-[9999] overflow-y-auto bg-[#050d12] text-white">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/80 via-black/30 to-transparent" />
      {!standalone && (
        <button
          type="button"
          onClick={onClose}
          className="absolute left-3 top-3 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-[#0a151b]/85 text-white/75 shadow-2xl backdrop-blur-xl transition-colors hover:text-primary"
          aria-label="Close tracking map"
        >
          <X className="h-5 w-5" />
        </button>
      )}

      <div className="relative mx-auto flex min-h-full w-full max-w-md flex-col justify-center px-5 py-20">
        <div className="rounded-[2rem] border border-white/10 bg-[#0a151b] p-6 shadow-2xl">
          <span className={`flex h-14 w-14 items-center justify-center rounded-2xl border ${tone}`}>
            {stalled ? (
              <AlertTriangle className="h-6 w-6" />
            ) : arrived ? (
              <CheckCircle2 className="h-6 w-6" />
            ) : (
              <CalendarDays className="h-6 w-6" />
            )}
          </span>
          <p className="mt-5 text-[10px] font-black uppercase tracking-widest text-white/40">
            {stalled ? "Error" : arrived ? "Arrived" : closed ? "Closed" : "Live tracking"}
          </p>
          <h2 className="mt-2 text-2xl font-black uppercase leading-tight tracking-tight">
            {title}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-white/60">{description}</p>
          {stalled && (
            <p className="mt-2 text-xs leading-relaxed text-white/45">
              Tracking resumes automatically when the vehicle moves again. If you need an update now,
              call your technician.
            </p>
          )}

          <div className="mt-5 space-y-2 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[9px] font-bold uppercase tracking-widest text-white/35">Technician</span>
              <span className="truncate text-[11px] font-black uppercase text-white/85">
                {data.tech?.name || "Technician assigned"}
              </span>
            </div>
            {data.tech?.mapId && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[9px] font-bold uppercase tracking-widest text-white/35">Tech ID</span>
                <span className="text-[11px] font-black uppercase text-white/85">{data.tech.mapId}</span>
              </div>
            )}
            {data.appointment?.window && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[9px] font-bold uppercase tracking-widest text-white/35">Appointment</span>
                <span className="text-[11px] font-black uppercase text-white/85">
                  {data.appointment.window}
                </span>
              </div>
            )}
            {data.job?.service && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-[9px] font-bold uppercase tracking-widest text-white/35">Service</span>
                <span className="truncate text-[11px] font-black uppercase text-white/85">
                  {data.job.service}
                </span>
              </div>
            )}
            {stalled && data.destination?.label && (
              <div className="flex items-start justify-between gap-3">
                <span className="text-[9px] font-bold uppercase tracking-widest text-white/35">Installing at</span>
                <span className="max-w-[65%] text-right text-[11px] font-black uppercase leading-snug text-white/85">
                  {data.destination.label}
                </span>
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {stalled && data.tech && (
              <InternetCallButton
                bookingId={data.bookingId}
                callPath={callPath}
                peerLabel={data.tech.name || "your technician"}
                label="Internet call technician"
                className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary text-[10px] font-black uppercase tracking-widest text-primary-foreground transition-opacity hover:opacity-90"
              />
            )}
            {stalled && (
              <button
                type="button"
                onClick={onRefresh}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/15 text-[10px] font-black uppercase tracking-widest text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
              >
                <RefreshCw className="h-4 w-4" /> Refresh status
              </button>
            )}
            {!standalone && (
              <button
                type="button"
                onClick={onClose}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/15 text-[10px] font-black uppercase tracking-widest text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
              >
                <ChevronDown className="h-4 w-4" /> Back to job
              </button>
            )}
          </div>

          <p className="mt-4 text-center text-[9px] font-bold uppercase tracking-widest text-white/30">
            This screen refreshes automatically.
          </p>
        </div>
      </div>
    </div>
  );
}

/**
 * Counts down to the arrival time the server computed from the technician's
 * latest position. The API is polled periodically, but a number that only moves
 * on poll looks frozen; this ticks every second and is reset by each new payload.
 */
function useArrivalCountdown(arrivalAt: string | null | undefined) {
  const [, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [arrivalAt]);
  return secondsUntil(arrivalAt, Date.now());
}

export function TrackingScreen({
  data,
  label,
  onClose,
  onRefresh,
  standalone = false,
  livePath,
  callPath,
}: {
  data: TrackingResponse;
  label: string;
  onClose: () => void;
  onRefresh: () => void;
  /** Public link view: no close button, the map is the whole page. */
  standalone?: boolean;
  /** Where the fast position loop reads from (token view vs signed-in view). */
  livePath?: string;
  /** Where the internet call gets its channel (token view vs signed-in view). */
  callPath?: string;
}) {
  const [fixRefresh, setFixRefresh] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const trackingState = data.tracking?.state ?? "live";
  const liveFix = useLiveFix(
    data.bookingId,
    Boolean(MAPBOX_TOKEN) && trackingState === "live",
    livePath,
    fixRefresh
  );
  const { arrived, distanceLeft, countdown, countdownLabel, trafficAware, approximate, stale, fix } =
    useLiveTracking(data, liveFix);
  const mapCadenceSeconds = Math.max(1, Math.round(LIVE_FIX_POLL_MS / 1_000));
  const statusText = arrived ? "On site" : countdown !== null ? countdownLabel : "Locating";
  const distanceText = distanceLeft !== null ? `${distanceLeft.toFixed(1)} mi` : "measuring";
  const [shared, setShared] = useState(false);
  // Collapsed by default: the live map gets the screen, and the sheet opens for
  // the technician's details when the customer asks for them.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const destination = data.destination;
  const mapsHref =
    destination.latitude !== null && destination.longitude !== null
      ? `https://www.google.com/maps/dir/?api=1&destination=${destination.latitude},${destination.longitude}`
      : "https://www.google.com/maps";
  const radioEnabled =
    !standalone && Boolean(data.tech) && !arrived && !CLOSED_STATUSES.includes(String(data.status));

    const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShared(true);
      window.setTimeout(() => setShared(false), 2500);
    } catch {
      /* clipboard blocked: the address bar still holds the link */
    }
  };

  // No live drive, no map: scheduled jobs, arrivals, closed jobs and stalled
  // drives all get a clear status screen instead of a fake countdown.
  if (trackingState !== "live") {
    return (
      <TrackingStatusScreen
        data={data}
        standalone={standalone}
        callPath={callPath}
        onClose={onClose}
        onRefresh={onRefresh}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-[9999] overflow-hidden bg-[#050d12] text-white">
      <LiveTrackMap
        data={data}
        liveFix={liveFix}
        detailsOpen={detailsOpen}
        label={label}
        arrived={arrived}
      />

      {/* Scrims keep the map readable under the floating cards. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-black/80 via-black/30 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/90 to-transparent" />

      {/* Destination card, top right, like the ride-hailing reference */}
      <a
        href={mapsHref}
        target="_blank"
        rel="noreferrer"
        className="absolute right-3 top-3 z-20 flex w-[48vw] max-w-[215px] flex-col gap-1.5 rounded-3xl border border-white/10 bg-[#0a151b]/90 p-3.5 shadow-2xl backdrop-blur-xl transition-colors hover:border-primary/40"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-primary">
          <MapPin className="h-4 w-4" />
        </span>
        <span className="text-[9px] font-black uppercase tracking-widest text-white/45">
          Installing at
        </span>
        <span className="line-clamp-2 text-[13px] font-black leading-tight text-white">
          {destination.label || "Your address"}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[8px] font-bold uppercase tracking-widest text-white/35">
          <Navigation className="h-3 w-3" /> Tap for directions
        </span>
      </a>

      {!standalone && (
        <button
          type="button"
          onClick={onClose}
          className="absolute left-3 top-3 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-[#0a151b]/85 text-white/75 shadow-2xl backdrop-blur-xl transition-colors hover:text-primary"
          aria-label="Close tracking map"
        >
          <X className="h-5 w-5" />
        </button>
      )}

      {/* Arrival card, bottom right above the sheet */}
      {!detailsOpen && (
        <div
          className="absolute right-3 z-20 rounded-3xl border border-white/10 bg-[#0a151b]/90 px-4 py-3 text-right shadow-2xl backdrop-blur-xl"
          style={{ bottom: "calc(6.75rem + env(safe-area-inset-bottom))" }}
        >
          <p className="text-[9px] font-black uppercase tracking-widest text-white/45">
            {arrived ? "Status" : "Arriving in"}
          </p>
          {arrived ? (
            <p className="text-2xl font-black uppercase leading-none tracking-tight text-emerald-300">
              On site
            </p>
          ) : countdown !== null ? (
            <>
              <p className="text-[2rem] font-black leading-none text-primary">{countdownLabel}</p>
              <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-white/45">
                {distanceText} away
                {trafficAware ? "" : " · est."}
              </p>
            </>
          ) : (
            <p className="text-xl font-black uppercase leading-none tracking-tight text-white/60">
              Locating
            </p>
          )}
        </div>
      )}

      <DevGeoJoystick
        bookingId={data.bookingId}
        latitude={(liveFix ?? data.fix)?.latitude ?? null}
        longitude={(liveFix ?? data.fix)?.longitude ?? null}
        onMoved={() => setFixRefresh((value) => value + 1)}
      />

      {profileOpen && (
        <TechProfileSheet
          data={data}
          label={label}
          etaText={statusText}
          distanceText={arrived ? "0.0 mi" : distanceLeft !== null ? distanceText : null}
          bookingId={data.bookingId}
          messagesEnabled={!standalone}
          callPath={callPath}
          onClose={() => setProfileOpen(false)}
        />
      )}

      {/* Bottom sheet: compact bar, or the technician's details when opened */}
      <div
        className={`absolute inset-x-0 bottom-0 z-30 rounded-t-[2rem] border-t border-white/10 bg-[#0a141a]/95 shadow-[0_-18px_50px_rgba(0,0,0,0.55)] backdrop-blur-xl ${
          detailsOpen ? "overflow-hidden" : ""
        }`}
      >
        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          aria-expanded={detailsOpen}
          aria-label={detailsOpen ? "Hide technician details" : "Show technician details"}
          className="block w-full"
        >
          <span className="mx-auto mt-2 block h-1 w-10 rounded-full bg-white/20" />
          {!detailsOpen ? (
            <span className="flex items-center gap-3 px-4 pb-3 pt-2 text-left">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/20 text-sm font-black uppercase text-primary">
                {data.tech?.initials || <Car className="h-5 w-5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-black uppercase leading-tight tracking-tight">
                  {data.tech?.name || "Technician assigned"}
                </span>
                <span className="block truncate text-[10px] font-bold uppercase tracking-widest text-white/45">
                  {data.vehicle?.label || "Mobile install crew"}
                  {data.vehicle?.type ? ` · ${data.vehicle.type}` : ""}
                </span>
                <span className="block truncate text-[10px] font-black uppercase tracking-widest text-primary">
                  {statusText}
                  {countdown !== null && !arrived ? ` · ${distanceText}` : ""}
                  <span className="text-white/40"> · Tap for details</span>
                </span>
              </span>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 text-white/70">
                <ChevronUp className="h-4 w-4" />
              </span>
            </span>
          ) : (
            <span className="block px-4 pb-1 pt-2" />
          )}
        </button>

        {detailsOpen && (
          <div className="max-h-[72dvh] overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {/* Stops and ETA, like the top of the reference sheet */}
            <div className="flex items-start justify-between gap-3 pb-3">
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <span className="mt-1 flex h-3 w-3 shrink-0 items-center justify-center rounded-full border-[3px] border-primary" />
                  <div className="min-w-0">
                    <p className="text-[9px] font-black uppercase tracking-widest text-white/40">
                      Live location
                    </p>
                    <p className="truncate text-[13px] font-black leading-tight">
                      {arrived ? "At your address" : fix ? "Technician en route" : "Locating technician"}
                    </p>
                    <p className="text-[9px] font-bold uppercase tracking-widest text-white/35">
                      {stale ? "Last known" : "Live"} · {formatFixAge(fix?.updatedAt)}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <p className="text-[9px] font-black uppercase tracking-widest text-white/40">
                      Installing at
                    </p>
                    <p className="truncate text-[13px] font-black leading-tight">
                      {destination.label || "Your address"}
                    </p>
                    <p className="truncate text-[9px] font-bold uppercase tracking-widest text-white/35">
                      {data.appointment?.window || "Confirmed"}
                      {data.job?.number ? ` · Job #${data.job.number}` : ""}
                    </p>
                  </div>
                </div>
              </div>

              <div className="shrink-0 text-right">
                {arrived ? (
                  <p className="text-xl font-black uppercase leading-none text-emerald-300">On site</p>
                ) : countdown !== null ? (
                  <>
                    <p className="text-2xl font-black leading-none text-primary">{countdownLabel}</p>
                    <p className="mt-1 text-[9px] font-bold uppercase tracking-widest text-white/45">
                      {distanceText} away
                    </p>
                  </>
                ) : (
                  <p className="text-[10px] font-bold uppercase tracking-widest text-white/50">
                    Locating
                  </p>
                )}
                <span className="mt-2 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/15 text-white/60">
                  <ChevronDown className="h-4 w-4" />
                </span>
              </div>
            </div>

            {/* Technician: avatar, name, vehicle, call / chat / walkie */}
            <div className="flex items-center gap-3 rounded-3xl border border-white/10 bg-white/[0.04] p-3">
              <button
                type="button"
                onClick={() => setProfileOpen(true)}
                aria-label={`Open profile for ${data.tech?.name || "your technician"}`}
                className="relative shrink-0 rounded-full transition-opacity hover:opacity-85"
              >
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-primary/45 to-primary/10 text-base font-black uppercase text-primary ring-2 ring-primary/40">
                  {data.tech?.initials || <Car className="h-6 w-6" />}
                </span>
                <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#0a141a] bg-primary text-primary-foreground">
                  <Check className="h-3 w-3" strokeWidth={3.2} />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-black uppercase leading-tight tracking-tight">
                  {data.tech?.name || "Technician assigned"}
                </p>
                <p className="truncate text-[10px] font-bold uppercase tracking-widest text-white/45">
                  {data.vehicle?.label || "Mobile install crew"}
                  {data.vehicle?.type ? ` · ${data.vehicle.type}` : ""}
                </p>
                <p className="truncate text-[9px] font-black uppercase tracking-widest text-primary/85">
                  {data.tech?.mapId ? `Tech ${data.tech.mapId}` : "Mobile install crew"}
                  {data.vehicle?.type ? "" : " · Verified"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {data.tech && (
                  <InternetCallButton
                    bookingId={data.bookingId}
                    callPath={callPath}
                    peerLabel={data.tech.name || "your technician"}
                    iconOnly
                    ariaLabel="Internet call technician"
                    className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
                  />
                )}
                {!standalone && (
                  <button
                    type="button"
                    onClick={() => setProfileOpen(true)}
                    aria-label="Message technician"
                    className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
                  >
                    <MessageSquare className="h-4 w-4" />
                  </button>
                )}
                {radioEnabled && <WalkieTalkie bookingId={data.bookingId} />}
              </div>
            </div>
            {radioEnabled && (
              <p className="mt-1.5 px-1 text-[8px] font-bold uppercase tracking-widest text-white/35">
                Walkie-talkie is live only. Nothing is recorded. If the other side is not on the
                radio, they miss it.
              </p>
            )}

            {/* Vehicle strip */}
            <div className="mt-3 flex items-center gap-3 rounded-3xl border border-white/10 bg-white/[0.04] p-3">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-black/35 text-primary">
                <VehicleGlyph className="h-12 w-9" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-black uppercase tracking-wide text-white/90">
                  {data.vehicle?.label || "Vehicle on file"}
                </p>
                <p className="text-[9px] font-bold uppercase tracking-widest text-white/40">
                  {data.job?.service || "Mobile installation"}
                  {data.vehicle?.type ? ` · ${data.vehicle.type}` : ""}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <span className="rounded-full border border-white/10 px-2 py-0.5 text-[8px] font-black uppercase tracking-widest text-white/60">
                    Mobile install crew
                  </span>
                  {data.appointment?.window && (
                    <span className="rounded-full border border-white/10 px-2 py-0.5 text-[8px] font-black uppercase tracking-widest text-white/60">
                      {data.appointment.window}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Three numbers a waiting customer checks */}
            <div className="mt-3 grid grid-cols-3 gap-2">
              <DetailTile label="Appointment" value={data.appointment?.window || "Confirmed"} />
              <DetailTile label="Arriving" value={arrived ? "On site" : statusText} />
              <DetailTile label="Distance" value={distanceLeft !== null ? distanceText : "—"} />
            </div>

            {data.tech?.funFact ? (
              <div className="mt-3 rounded-2xl border border-primary/25 bg-primary/[0.07] p-3">
                <p className="flex items-center gap-1.5 text-[8px] font-black uppercase tracking-widest text-primary">
                  <Sparkles className="h-3 w-3" /> About {firstName(data.tech.name)}
                </p>
                <p className="mt-1 text-[12px] font-semibold leading-snug text-white/80">
                  {data.tech.funFact}
                </p>
              </div>
            ) : null}

            <div className="mt-3 space-y-1 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
              <p className="text-[8px] font-black uppercase tracking-widest text-white/35">Job details</p>
              <JobDetail label="Service" value={data.job?.service || "Mobile installation"} />
              <JobDetail label="Job no." value={data.job?.number ? `#${data.job.number}` : "—"} />
              <JobDetail label="Status" value={label} />
            </div>

            {/* Actions, like the bottom of the reference sheet */}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <a
                href={mapsHref}
                target="_blank"
                rel="noreferrer"
                className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/12 text-[10px] font-black uppercase tracking-widest text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Navigation className="h-3.5 w-3.5" />
                Open in maps
              </a>
              <button
                type="button"
                onClick={share}
                className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary text-[10px] font-black uppercase tracking-widest text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Share2 className="h-3.5 w-3.5" />
                {shared ? "Link copied" : "Share live location"}
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-white/35">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-amber-400" : "animate-pulse bg-emerald-400"}`}
                />
                {stale ? "Last known position" : "Live"} · {formatFixAge(fix?.updatedAt)} · refreshes every{" "}
                {mapCadenceSeconds}s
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
        )}
      </div>
    </div>
  );
}

/**
 * The numbers the tracking screen shows, measured from the newest fix when one
 * exists and from the payload otherwise.
 */
function useLiveTracking(data: TrackingResponse, liveFix: ReturnType<typeof useLiveFix>) {
  const live = (data.tracking?.state ?? "live") === "live";
  // The fast fix and the slower payload describe the same technician; always
  // read age and position from the newest one so "last updated" and the ETA
  // never disagree.
  const currentFix = live ? liveFix ?? data.fix : null;

  const liveEstimate = useMemo(() => {
    const geometry = data.route?.geometry;
    const duration = data.route?.durationSeconds;
    if (!live || !currentFix || !geometry || !duration) return null;
    const progress = routeProgress(geometry, currentFix);
    if (!progress) return null;
    // Use the same arithmetic as the server: a traffic re-price holds the time
    // for the rest of the frozen line from the mile it was priced at. A naive
    // fraction of the original duration disagreed with the server's ETA after a
    // refresh, so the sheet and the map showed two different countdowns.
    const total = routeMiles(geometry) || data.route?.distanceMiles || 0;
    const repriced = data.route?.repriced;
    let seconds: number;
    if (repriced && total > repriced.atMiles + 0.01) {
      const share = (progress.milesDriven - repriced.atMiles) / (total - repriced.atMiles);
      seconds = Math.max(30, Math.round(repriced.durationSeconds * (1 - Math.min(1, Math.max(0, share)))));
    } else {
      seconds = Math.max(30, Math.round(duration * (1 - progress.fraction)));
    }
    // Count down to a fixed clock time measured from when this position was
    // reported. Anchoring to "now" would reset the minutes on every poll and
    // leave the countdown out of step with the position update.
    const fixMs = new Date(currentFix.updatedAt).getTime();
    const anchor = Number.isFinite(fixMs) ? Math.min(fixMs, Date.now()) : Date.now();
    return {
      arrivalAt: new Date(anchor + seconds * 1_000).toISOString(),
      seconds,
      miles: progress.milesRemaining,
    };
  }, [live, currentFix, data.route]);

  // Arrival is a geofence around the newest fix too: a payload computed while the
  // car was at the address must not keep saying "on site" after it moved away.
  const liveMiles =
    live && currentFix && data.destination.latitude !== null && data.destination.longitude !== null
      ? distanceMiles(
          currentFix.latitude,
          currentFix.longitude,
          data.destination.latitude,
          data.destination.longitude
        )
      : null;
  const arrived = live
    ? liveMiles !== null
      ? liveMiles <= ARRIVAL_RADIUS_MILES
      : data.arrived
    : data.tracking?.state === "arrived";
  // A car that is briefly off the drawn line (a detour, a bad fix) has no route
  // progress, and the payload's arrival time would then be minutes old. The
  // straight-line estimate keeps the countdown honest until it rejoins.
  const straightEstimate =
    live && !liveEstimate && liveMiles !== null
      ? travelEstimate({
          arrived,
          remainingSeconds: null,
          remainingMiles: null,
          straightMiles: liveMiles,
          anchorAt: currentFix?.updatedAt ?? null,
        })
      : null;
  const countdown = useArrivalCountdown(
    live
      ? arrived
        ? data.arrivalAt
        : liveEstimate?.arrivalAt ?? straightEstimate?.arrivalAt ?? data.arrivalAt
      : null
  );
  const { trafficAware, approximate } = routeFlags(data.route?.source);
  // "~" only on a real count: "~Arriving now" would read as a bug.
  const countdownLabel =
    approximate && countdown !== null && countdown > 60
      ? `~${formatCountdown(countdown)}`
      : formatCountdown(countdown);

  return {
    arrived,
    countdown,
    countdownLabel,
    distanceLeft: arrived ? 0 : liveEstimate?.miles ?? liveMiles ?? data.distanceMiles,
    trafficAware,
    approximate,
    stale: !live || (currentFix?.stale ?? false),
    fix: currentFix,
  };
}

/**
 * Full-bleed 3D map.
 *
 * Drawn layers, in order: the glowing route ahead of the car, the pulsing pin
 * at the address, then the 3D vehicle marker rotated to its heading. The camera
 * stays zoomed in and tilted like a ride-hailing app: it fits the trip when the
 * technician is still far, and rides with the car at street level once close.
 */
function LiveTrackMap({
  data,
  liveFix,
  detailsOpen,
  label,
  arrived,
}: {
  data: TrackingResponse;
  /** Position feed shared with the overlay, so both count down from one fix. */
  liveFix: ReturnType<typeof useLiveFix>;
  /** Whether the bottom sheet is expanded, so the map hides its controls. */
  detailsOpen: boolean;
  label: string;
  arrived: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const techMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const destMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const carLayerRef = useRef<Car3DLayer | null>(null);
  const cameraRef = useRef<"near" | "far" | "trip" | "free" | null>(null);
  const carPosRef = useRef<[number, number] | null>(null);
  const fixRef = useRef<TrackingResponse["fix"]>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [tilted, setTilted] = useState(true);
  const [bubble, setBubble] = useState<{ x: number; y: number } | null>(null);

  const baseFix = liveFix ?? data.fix;

  useEffect(() => {
    if (!containerRef.current) return;
    mapboxgl.accessToken = MAPBOX_TOKEN || PLACEHOLDER_TOKEN;
    const brand = brandColor();

    const map = new mapboxgl.Map({
      container: containerRef.current,
      ...(MAPBOX_TOKEN
        ? { style: SIMPLE_MAP_STYLE, config: SIMPLE_MAP_CONFIG }
        : { style: fallbackStyle() }),
      center: [
        baseFix?.longitude ?? data.destination.longitude ?? -104.99,
        baseFix?.latitude ?? data.destination.latitude ?? 39.74,
      ],
      zoom: 15.4,
      pitch: MAP_PITCH,
      bearing: 0,
      antialias: true,
      attributionControl: false,
      logoPosition: "bottom-left",
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 65,
    } as mapboxgl.MapOptions);
    mapRef.current = map;
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    map.on("dragstart", () => {
      cameraRef.current = "free";
    });

    const updateBubble = () => {
      const pos = carPosRef.current;
      if (!pos) return;
      const point = map.project(pos);
      const width = map.getContainer().clientWidth;
      setBubble({
        x: Math.max(76, Math.min(width - 76, point.x)),
        y: Math.max(96, point.y - 82),
      });
    };
    map.on("move", updateBubble);

    map.on("load", () => {
      // Standard's night atmosphere fades distant layers on a tilted zoomed-out
      // view; turning it off keeps the whole route the same bright glow.
      try {
        map.setFog(null);
      } catch {
        /* basemap has no fog to clear */
      }
      const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

      // Real 3D car drawn by Three.js in a Mapbox custom layer.
      const startLng = baseFix?.longitude ?? data.destination.longitude ?? -104.99;
      const startLat = baseFix?.latitude ?? data.destination.latitude ?? 39.74;
      const startHeading =
        baseFix?.heading !== null && baseFix?.heading !== undefined && Number.isFinite(Number(baseFix.heading))
          ? Number(baseFix.heading)
          : 0;
      const carLayer = createCar3DLayer(
        { lng: startLng, lat: startLat, heading: startHeading },
        brand
      );
      carLayerRef.current = carLayer;
      map.addLayer(carLayer);

      map.addSource("route", { type: "geojson", data: empty });
      // Three passes make a glowing blue route: a wide soft bloom, a brighter
      // halo around the road, then a near-white core.
      map.addLayer({
        id: "route-glow",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        // Standard's night lighting dims custom layers unless they emit light
        // themselves; without emissive strength the blue route renders almost
        // black. 1 keeps the brand blue at full brightness.
        paint: {
          "line-color": ROUTE_BLUE,
          "line-width": 44,
          "line-blur": 22,
          "line-opacity": 0.6,
          "line-emissive-strength": 1,
        },
      });
      map.addLayer({
        id: "route-halo",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ROUTE_BLUE_HALO,
          "line-width": 16,
          "line-blur": 5,
          "line-opacity": 0.95,
          "line-emissive-strength": 1,
        },
      });
      map.addLayer({
        id: "route-line",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ROUTE_CORE,
          "line-width": 5,
          "line-opacity": 1,
          "line-emissive-strength": 1,
        },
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
      carLayerRef.current = null;
      map.remove();
      mapRef.current = null;
      cameraRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const brand = brandColor();
    const { destination } = data;
    const fix = baseFix;
    fixRef.current = fix;
    const hasDest = destination.latitude !== null && destination.longitude !== null;

    if (hasDest) {
      if (!destMarkerRef.current) {
        const el = document.createElement("div");
        el.className = "mmc-pin-marker";
        el.style.setProperty("--mmc-brand", brand);
        el.innerHTML = `
          <span class="mmc-pin-ring"></span>
          <span class="mmc-pin-ring mmc-pin-ring-2"></span>
          <svg class="mmc-pin-icon" viewBox="0 0 38 48" fill="none" aria-hidden="true">
            <path d="M19 46.5C19 46.5 5 30.3 5 18.5C5 10.7 11.3 4.5 19 4.5C26.7 4.5 33 10.7 33 18.5C33 30.3 19 46.5 19 46.5Z" fill="${brand}" stroke="#04121f" stroke-opacity="0.4" stroke-width="1.6"/>
            <circle cx="19" cy="18.5" r="6.4" fill="#06141c"/>
            <circle cx="19" cy="18.5" r="2.4" fill="${brand}" fill-opacity="0.65"/>
          </svg>`;
        destMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: "bottom" })
          .setLngLat([destination.longitude!, destination.latitude!])
          .addTo(map);
      } else {
        destMarkerRef.current.setLngLat([destination.longitude!, destination.latitude!]);
      }
    }

    if (fix) {
      let routeCoordinates: [number, number][] | null = null;
      if (hasDest) {
        // Only the road still ahead is drawn. The stretch the car has already
        // passed over is erased from the line so the map reads "this much left".
        let coordinates: [number, number][] = [
          [fix.longitude, fix.latitude],
          [destination.longitude!, destination.latitude!],
        ];
        const planned = data.route?.geometry;
        if (planned && planned.length > 1) {
          const progress = routeProgress(planned, fix);
          const from = progress ? Math.max(0, Math.min(planned.length - 2, progress.index - 1)) : 0;
          const ahead = planned.slice(from);
          coordinates = ahead.length > 1 ? ahead : planned;
        }
        routeCoordinates = coordinates;
        (map.getSource("route") as mapboxgl.GeoJSONSource | undefined)?.setData({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates },
        });
      }

      // Keep the live map to the route corridor and a 0.3 mile margin. Panning
      // away from the drive is not possible, and only those tiles load.
      const bounds = trackingBounds([
        ...(routeCoordinates ?? []),
        [fix.longitude, fix.latitude],
      ]);
      if (bounds) map.setMaxBounds(bounds);

      // A position anchor for the 3D car. It has no visual of its own: a DOM
      // halo would sit on top of the WebGL canvas and wash the paint out.
      if (!techMarkerRef.current) {
        const el = document.createElement("div");
        el.className = "mmc-vehicle-marker";
        el.style.setProperty("--mmc-brand", brand);
        el.style.pointerEvents = "none";
        techMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: "center" })
          .setLngLat([fix.longitude, fix.latitude])
          .addTo(map);
      }

      if (techMarkerRef.current) {
        slideMarker(techMarkerRef.current, [fix.longitude, fix.latitude]);
      }
      const heading =
        fix.heading !== null && Number.isFinite(Number(fix.heading)) ? Number(fix.heading) : null;
      carLayerRef.current?.update(fix.longitude, fix.latitude, heading);

      carPosRef.current = [fix.longitude, fix.latitude];
      const point = map.project([fix.longitude, fix.latitude]);
      const width = map.getContainer().clientWidth;
      setBubble({
        x: Math.max(76, Math.min(width - 76, point.x)),
        y: Math.max(96, point.y - 82),
      });
    }

    if (hasDest && fix && cameraRef.current !== "free") {
      const car: [number, number] = [fix.longitude, fix.latitude];
      const address: [number, number] = [destination.longitude!, destination.latitude!];
      const pitch = tilted ? MAP_PITCH : 0;
      const milesToAddress = distanceMiles(fix.latitude, fix.longitude, address[1], address[0]);

      if (milesToAddress <= CLOSE_TO_DESTINATION_MILES) {
        // Street level: the camera rides with the car, zoomed right in.
        map.easeTo({
          center: car,
          zoom: FOLLOW_ZOOM,
          pitch,
          bearing: 0,
          duration: 850,
          padding: { top: 0, bottom: detailsOpen ? 220 : 110, left: 0, right: 0 },
        });
        cameraRef.current = "near";
      } else if (milesToAddress <= DESTINATION_FIT_MILES) {
        // Close enough to see both: frame the car and the pin together.
        const bounds = new mapboxgl.LngLatBounds(address, address);
        bounds.extend(car);
        const camera = map.cameraForBounds(bounds, {
          padding: { top: 165, bottom: detailsOpen ? 300 : 185, left: 64, right: 64 },
        });
        const zoom = Math.min(camera?.zoom ?? TRIP_MAX_ZOOM, TRIP_MAX_ZOOM);
        const center = camera?.center ?? {
          lng: (car[0] + address[0]) / 2,
          lat: (car[1] + address[1]) / 2,
        };
        map.easeTo({ center, zoom, pitch, bearing: 0, duration: 850 });
        cameraRef.current = "trip";
      } else {
        // Still far: keep the zoomed-in neighbourhood view on the car and let
        // the glowing route lead toward the address off screen.
        map.easeTo({
          center: car,
          zoom: TRIP_FOLLOW_ZOOM,
          pitch,
          bearing: 0,
          duration: 850,
          padding: { top: 0, bottom: detailsOpen ? 220 : 110, left: 0, right: 0 },
        });
        cameraRef.current = "far";
      }
    }
  }, [data, ready, liveFix, baseFix, tilted, detailsOpen]);

  const recenter = () => {
    const map = mapRef.current;
    const fix = fixRef.current;
    const { destination } = data;
    if (!map) return;
    cameraRef.current = null;
    const pitch = tilted ? MAP_PITCH : 0;
    if (destination.latitude !== null && destination.longitude !== null && fix) {
      const miles = distanceMiles(fix.latitude, fix.longitude, destination.latitude, destination.longitude);
      if (miles <= CLOSE_TO_DESTINATION_MILES) {
        map.easeTo({ center: [fix.longitude, fix.latitude], zoom: FOLLOW_ZOOM, pitch, bearing: 0, duration: 700 });
        cameraRef.current = "near";
        return;
      }
      if (miles > DESTINATION_FIT_MILES) {
        map.easeTo({ center: [fix.longitude, fix.latitude], zoom: TRIP_FOLLOW_ZOOM, pitch, bearing: 0, duration: 700 });
        cameraRef.current = "far";
        return;
      }
      const bounds = new mapboxgl.LngLatBounds(
        [destination.longitude, destination.latitude],
        [destination.longitude, destination.latitude]
      );
      bounds.extend([fix.longitude, fix.latitude]);
      const camera = map.cameraForBounds(bounds, {
        padding: { top: 165, bottom: detailsOpen ? 300 : 185, left: 64, right: 64 },
      });
      map.easeTo({
        center: camera?.center ?? [fix.longitude, fix.latitude],
        zoom: Math.min(camera?.zoom ?? TRIP_MAX_ZOOM, TRIP_MAX_ZOOM),
        pitch,
        bearing: 0,
        duration: 700,
      });
      cameraRef.current = "trip";
    } else if (destination.latitude !== null && destination.longitude !== null) {
      map.easeTo({ center: [destination.longitude, destination.latitude], zoom: 15.5, pitch, bearing: 0, duration: 600 });
    } else if (fix) {
      map.easeTo({ center: [fix.longitude, fix.latitude], zoom: FOLLOW_ZOOM, pitch, bearing: 0, duration: 600 });
    }
  };

  const fitTrip = () => {
    const map = mapRef.current;
    const fix = fixRef.current;
    const { destination } = data;
    if (!map) return;
    const pitch = tilted ? MAP_PITCH : 0;
    if (destination.latitude !== null && destination.longitude !== null && fix) {
      const bounds = new mapboxgl.LngLatBounds(
        [destination.longitude, destination.latitude],
        [destination.longitude, destination.latitude]
      );
      bounds.extend([fix.longitude, fix.latitude]);
      const camera = map.cameraForBounds(bounds, {
        padding: { top: 165, bottom: detailsOpen ? 300 : 185, left: 64, right: 64 },
      });
      map.easeTo({
        center: camera?.center ?? [fix.longitude, fix.latitude],
        zoom: Math.min(camera?.zoom ?? TRIP_MAX_ZOOM, TRIP_MAX_ZOOM),
        pitch,
        bearing: 0,
        duration: 700,
      });
      cameraRef.current = "free";
    } else if (destination.latitude !== null && destination.longitude !== null) {
      map.easeTo({ center: [destination.longitude, destination.latitude], zoom: 15.5, pitch, bearing: 0, duration: 600 });
    }
  };

  const toggleTilt = () => {
    const next = !tilted;
    setTilted(next);
    mapRef.current?.easeTo({ pitch: next ? MAP_PITCH : 0, duration: 500 });
  };

  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" />

      {/* Status bubble pinned near the car, like the reference */}
      {bubble && !detailsOpen && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full"
          style={{ left: bubble.x, top: bubble.y }}
        >
          <div className="relative flex flex-col items-center gap-1 rounded-2xl border border-white/10 bg-[#0a151b]/92 px-3 py-2 text-center shadow-2xl backdrop-blur-md">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/20 text-primary">
              <MessageSquare className="h-3.5 w-3.5" />
            </span>
            <p className="max-w-[8.5rem] text-[10px] font-black leading-tight text-white">
              {arrived ? "Your technician is on site" : label}
            </p>
            <span className="absolute -bottom-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b border-r border-white/10 bg-[#0a151b]/92" />
          </div>
        </div>
      )}

      {/* Map controls, bottom left above the compact sheet */}
      {!detailsOpen && (
        <div
          className="absolute left-3 z-20 flex items-center gap-2"
          style={{ bottom: "calc(6.75rem + env(safe-area-inset-bottom))" }}
        >
          <MapControl label="Follow the technician" onClick={recenter}>
            <Navigation className="h-4 w-4" />
          </MapControl>
          <MapControl label={tilted ? "Switch to 2D map" : "Switch to 3D map"} onClick={toggleTilt}>
            <Layers className="h-4 w-4" />
          </MapControl>
          <MapControl label="Show the whole trip" onClick={fitTrip}>
            <LocateFixed className="h-4 w-4" />
          </MapControl>
        </div>
      )}

      {mapError && (
        <p className="absolute left-1/2 top-20 z-20 -translate-x-1/2 rounded-lg bg-background/80 px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-amber-300">
          {mapError}
        </p>
      )}
    </div>
  );
}

/** The 3D car glyph, reused in the technician sheet. */
function VehicleGlyph({ className = "" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 56 88" fill="none" aria-hidden="true">
      <ellipse cx="28" cy="58" rx="23" ry="26" fill="#000000" opacity="0.35" />
      <path
        d="M28 3C36.5 3 42.5 8.5 44.5 17L48 34L48 66C48 78 39.5 85 28 85C16.5 85 8 78 8 66L8 34L11.5 17C13.5 8.5 19.5 3 28 3Z"
        fill="currentColor"
      />
      <path d="M14 22C15.5 13.5 20.5 8.5 28 8.5C35.5 8.5 40.5 13.5 42 22L44 33L12 33Z" fill="#ffffff" opacity="0.28" />
      <path d="M13 35H43L41.5 51C41.2 54 38.8 56 35.8 56H20.2C17.2 56 14.8 54 14.5 51Z" fill="#0b1a22" />
      <path d="M18 36H38L37 46H19Z" fill="currentColor" opacity="0.9" />
      <path d="M17 20L39 20L40 28L16 28Z" fill="#ffffff" opacity="0.08" />
      <rect x="4.5" y="27" width="6" height="4" rx="2" fill="currentColor" />
      <rect x="45.5" y="27" width="6" height="4" rx="2" fill="currentColor" />
      <rect x="14.5" y="5.5" width="8" height="3" rx="1.5" fill="#fff8d6" />
      <rect x="33.5" y="5.5" width="8" height="3" rx="1.5" fill="#fff8d6" />
      <rect x="15" y="79" width="7" height="2.6" rx="1.3" fill="#ff5a4d" />
      <rect x="34" y="79" width="7" height="2.6" rx="1.3" fill="#ff5a4d" />
    </svg>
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

function DetailTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
      <p className="text-[8px] font-black uppercase tracking-widest text-white/35">{label}</p>
      <p className="mt-0.5 truncate text-[11px] font-black uppercase text-white/85">{value}</p>
    </div>
  );
}

function firstName(name: string) {
  return name.split(/\s+/)[0] || "the crew";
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
      title={label}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-[#0a151b]/85 text-white/80 backdrop-blur-xl transition-colors hover:border-primary/50 hover:text-primary"
    >
      {children}
    </button>
  );
}
