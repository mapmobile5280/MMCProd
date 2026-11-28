"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import {
  Car,
  Loader2,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  RefreshCw,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  ARRIVAL_RADIUS_MILES,
  CARD_POLL_MS,
  MAP_POLL_MS,
  TECH_RING_RADIUS_MILES,
  circlePolygon,
  formatFixAge,
  phaseLabel,
  type TrackingPayload,
} from "@/lib/tech-tracking";

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || "";

type TrackingResponse = TrackingPayload & { phaseLabel?: string };

async function authHeader(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
}

/**
 * The customer's view of one job in flight.
 *
 * Two cadences, on purpose: the card refreshes every two minutes (enough to
 * know the tech is still coming), and the map modal polls every fifteen seconds
 * only while it is open, which is what makes the marker and its ring look live
 * without a websocket or a battery-draining always-on loop.
 */
export function TechTracking({ bookingId }: { bookingId: string }) {
  const [data, setData] = useState<TrackingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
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

  const waiting = data.waitingForTech;
  const eta = data.etaMinutes;
  const stale = data.fix?.stale ?? false;

  if (waiting) {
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
              Once one accepts, you will see their name, live location and arrival time here.
              {data.appointment?.window ? ` Scheduled for ${data.appointment.window}.` : ""}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="rounded-3xl border border-primary/25 bg-primary/[0.06] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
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
                <p className="text-2xl font-black leading-none text-primary">{eta}</p>
                <p className="text-[9px] font-bold uppercase tracking-widest text-foreground/45">
                  min away · approx
                </p>
              </>
            ) : (
              <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                Locating
              </p>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-[10px] font-black uppercase tracking-widest text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Navigation className="h-3.5 w-3.5" />
            Live map
          </button>

          {data.contact.call && (
            <a
              href={data.contact.call}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 px-4 text-[10px] font-black uppercase tracking-widest text-foreground/70 transition-colors hover:border-primary/40 hover:text-primary"
            >
              <Phone className="h-3.5 w-3.5" />
              Call tech
            </a>
          )}
          {data.contact.sms && (
            <a
              href={data.contact.sms}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 px-4 text-[10px] font-black uppercase tracking-widest text-foreground/70 transition-colors hover:border-primary/40 hover:text-primary"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Text
            </a>
          )}

          <span className="ml-auto inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-foreground/40">
            <span
              className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-amber-400" : "bg-emerald-400 animate-pulse"}`}
            />
            {stale ? "Last known position" : "Live"} · {formatFixAge(data.fix?.updatedAt)}
          </span>
        </div>

        {data.distanceMiles !== null && (
          <p className="mt-3 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
            <MapPin className="h-3 w-3 text-primary" />
            {data.distanceMiles.toFixed(1)} mi to {data.destination?.label || "your address"}
          </p>
        )}
      </div>

      {open && (
        <div
          className="fixed inset-0 z-[9999] flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="flex h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-white/10 bg-background sm:h-[min(680px,86vh)] sm:max-w-3xl sm:rounded-3xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-primary/80">
                  {data.arrived ? "On site" : eta !== null ? `${eta} min away` : label}
                </p>
                <h3 className="text-base font-black uppercase tracking-tight">
                  {data.tech?.name || "Technician"} · {data.distanceMiles?.toFixed(1) ?? "—"} mi
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void load()}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 text-foreground/60 hover:text-primary"
                  aria-label="Refresh location"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 text-foreground/60 hover:text-primary"
                  aria-label="Close map"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative min-h-0 flex-1">
              <LiveTrackMap data={data} />
              <div className="pointer-events-none absolute left-3 top-3 rounded-xl bg-background/80 px-3 py-2 text-[9px] font-bold uppercase tracking-widest text-foreground/60 backdrop-blur">
                <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-cyan-400 align-middle" />
                arrival zone {ARRIVAL_RADIUS_MILES} mi
                <span className="ml-3 mr-2 inline-block h-1.5 w-1.5 rounded-full bg-primary align-middle" />
                technician
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-white/10 px-5 py-4">
              <span className="text-[9px] font-bold uppercase tracking-widest text-foreground/40">
                Updates every 15s while open · {formatFixAge(data.fix?.updatedAt)}
              </span>
              <div className="flex gap-2">
                {data.contact.call && (
                  <a
                    href={data.contact.call}
                    className="inline-flex h-9 items-center gap-2 rounded-xl bg-primary px-3 text-[10px] font-black uppercase tracking-widest text-primary-foreground"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    Call
                  </a>
                )}
                {data.contact.sms && (
                  <a
                    href={data.contact.sms}
                    className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 px-3 text-[10px] font-black uppercase tracking-widest text-foreground/70"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Text
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * 2D map with two geofences:
 *   - the technician's ring travels with them (redrawn from each fix), so the
 *     customer sees a moving "where they are" zone rather than a bare dot;
 *   - the arrival fence around the address turns solid and green the moment the
 *     tech is inside it, which is the same 0.25 mi rule the tech app enforces.
 */
function LiveTrackMap({ data }: { data: TrackingResponse }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const techMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const destMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const fittedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!MAPBOX_TOKEN || !containerRef.current) return;
    mapboxgl.accessToken = MAPBOX_TOKEN;

    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: "mapbox://styles/mapbox/dark-v11",
      center: [data.destination.longitude ?? -104.99, data.destination.latitude ?? 39.74],
      zoom: 12,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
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
        paint: { "fill-color": ["case", ["get", "inside"], "#22d3ee", "#22d3ee"], "fill-opacity": 0.12 },
      });
      map.addLayer({
        id: "arrival-zone-line",
        type: "line",
        source: "arrival-zone",
        paint: { "line-color": "#22d3ee", "line-width": 1.5, "line-dasharray": [2, 2], "line-opacity": 0.8 },
      });

      map.addSource("tech-zone", { type: "geojson", data: empty });
      map.addLayer({
        id: "tech-zone-fill",
        type: "fill",
        source: "tech-zone",
        paint: { "fill-color": "#38bdf8", "fill-opacity": 0.1 },
      });
      map.addLayer({
        id: "tech-zone-line",
        type: "line",
        source: "tech-zone",
        paint: { "line-color": "#38bdf8", "line-width": 1.5, "line-opacity": 0.9 },
      });

      map.addSource("route", { type: "geojson", data: empty });
      map.addLayer({
        id: "route-line",
        type: "line",
        source: "route",
        paint: { "line-color": "#38bdf8", "line-width": 2, "line-dasharray": [0.5, 1.5], "line-opacity": 0.55 },
      });

      setReady(true);
    });

    map.on("error", () => setMapError("Map tiles could not load"));

    return () => {
      techMarkerRef.current?.remove();
      destMarkerRef.current?.remove();
      techMarkerRef.current = null;
      destMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const { destination, fix } = data;
    const hasDest = destination.latitude !== null && destination.longitude !== null;

    if (hasDest) {
      const zone = circlePolygon(destination.longitude!, destination.latitude!, ARRIVAL_RADIUS_MILES);
      (map.getSource("arrival-zone") as mapboxgl.GeoJSONSource | undefined)?.setData(zone);

      if (!destMarkerRef.current) {
        const el = document.createElement("div");
        el.style.cssText =
          "width:28px;height:28px;border-radius:9999px;background:#0f172a;border:2px solid #22d3ee;display:flex;align-items:center;justify-content:center;color:#22d3ee;font-size:12px";
        el.textContent = "▲";
        destMarkerRef.current = new mapboxgl.Marker({ element: el })
          .setLngLat([destination.longitude!, destination.latitude!])
          .addTo(map);
      } else {
        destMarkerRef.current.setLngLat([destination.longitude!, destination.latitude!]);
      }
    }

    if (fix) {
      const ring = circlePolygon(fix.longitude, fix.latitude, TECH_RING_RADIUS_MILES);
      (map.getSource("tech-zone") as mapboxgl.GeoJSONSource | undefined)?.setData(ring);

      if (hasDest) {
        (map.getSource("route") as mapboxgl.GeoJSONSource | undefined)?.setData({
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: [
              [fix.longitude, fix.latitude],
              [destination.longitude!, destination.latitude!],
            ],
          },
        });
      }

      if (!techMarkerRef.current) {
        const el = document.createElement("div");
        el.style.cssText =
          "width:34px;height:34px;border-radius:9999px;background:#38bdf8;color:#04121f;display:flex;align-items:center;justify-content:center;font-weight:900;box-shadow:0 0 0 6px rgba(56,189,248,0.18)";
        el.textContent = "▶";
        techMarkerRef.current = new mapboxgl.Marker({ element: el })
          .setLngLat([fix.longitude, fix.latitude])
          .addTo(map);
      } else {
        techMarkerRef.current.setLngLat([fix.longitude, fix.latitude]);
      }
    }

    if (!fittedRef.current && hasDest && fix) {
      const bounds = new mapboxgl.LngLatBounds(
        [destination.longitude!, destination.latitude!],
        [destination.longitude!, destination.latitude!]
      );
      bounds.extend([fix.longitude, fix.latitude]);
      map.fitBounds(bounds, { padding: 64, maxZoom: 14, duration: 0 });
      fittedRef.current = true;
    }
  }, [data, ready]);

  if (!MAPBOX_TOKEN) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 bg-black/30 p-6 text-center">
        <MapPin className="h-6 w-6 text-primary" />
        <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/50">
          Live map needs a Mapbox token
        </p>
        <p className="max-w-xs text-[10px] text-foreground/35">
          Set NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN to render the technician and the arrival zone.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {mapError && (
        <p className="absolute bottom-3 left-3 rounded-lg bg-background/80 px-2 py-1 text-[9px] font-bold uppercase tracking-widest text-amber-300">
          {mapError}
        </p>
      )}
    </div>
  );
}
