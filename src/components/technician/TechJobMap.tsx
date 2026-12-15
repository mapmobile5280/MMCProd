"use client";

import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { MapPin } from "lucide-react";
import type { TechJobPayload } from "@/lib/tech-tracking";
import { useLiveFix } from "@/lib/use-live-fix";
import { slideMarker } from "@/lib/map-slide";
import {
  MAP_BRAND,
  ROUTE_BLUE,
  ROUTE_BLUE_HALO,
  ROUTE_CORE,
  SIMPLE_MAP_CONFIG,
  SIMPLE_MAP_STYLE,
} from "@/lib/map-style";

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || "";

function brandColor() {
  return MAP_BRAND;
}

/**
 * The technician's own view of the drive: their truck, the customer's address and
 * the road route between them. It reads the same payload the customer map gets,
 * so the crew and the customer are never looking at two different ETAs.
 */
export function TechJobMap({
  bookingId,
  destination,
  fix,
  routeGeometry,
  arrived,
  fill = false,
}: {
  bookingId: string;
  destination: TechJobPayload["destination"];
  fix: TechJobPayload["fix"];
  routeGeometry: [number, number][] | null;
  arrived: boolean;
  /** Full-screen overlay mode: the map is the whole surface, not a card. */
  fill?: boolean;
}) {
  // The crew's map follows its own one-second feed; the page around it does not
  // re-render, so the status buttons and details stay still while the truck moves.
  const liveFix = useLiveFix(bookingId, Boolean(MAPBOX_TOKEN));
  const activeFix = liveFix ?? fix;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const techMarker = useRef<mapboxgl.Marker | null>(null);
  const techEl = useRef<HTMLDivElement | null>(null);
  const destMarker = useRef<mapboxgl.Marker | null>(null);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);

  const hasDestination = destination.latitude !== null && destination.longitude !== null;

  useEffect(() => {
    if (!MAPBOX_TOKEN || !containerRef.current) return;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    const brand = brandColor();

    const map = new mapboxgl.Map({
      container: containerRef.current,
      ...(MAPBOX_TOKEN
        ? { style: SIMPLE_MAP_STYLE, config: SIMPLE_MAP_CONFIG }
        : { style: "mapbox://styles/mapbox/dark-v11" }),
      center: [destination.longitude ?? -104.99, destination.latitude ?? 39.74],
      zoom: 12.5,
      pitch: 0,
      bearing: 0,
      attributionControl: false,
      logoPosition: "bottom-left",
      dragRotate: false,
    } as mapboxgl.MapOptions);
    mapRef.current = map;

    map.on("load", () => {
      try {
        map.setFog(null);
      } catch {
        /* basemap has no fog to clear */
      }
      const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
      map.addSource("route", { type: "geojson", data: empty });
      map.addLayer({
        id: "route-glow",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ROUTE_BLUE,
          "line-width": 34,
          "line-blur": 18,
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
          "line-width": 12,
          "line-blur": 4,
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
          "line-width": 4,
          "line-opacity": 1,
          "line-emissive-strength": 1,
        },
      });
      setReady(true);
    });

    return () => {
      techMarker.current?.remove();
      destMarker.current?.remove();
      techMarker.current = null;
      destMarker.current = null;
      techEl.current = null;
      map.remove();
      mapRef.current = null;
    };
    // The map is built once; markers and the route are updated by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Destination pin.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !hasDestination) return;
    const brand = brandColor();
    if (!destMarker.current) {
      const el = document.createElement("div");
      el.style.cssText =
        "width:32px;height:32px;border-radius:999px;display:flex;align-items:center;justify-content:center;" +
        `background:#050d12;border:2px solid ${brand};color:${brand};box-shadow:0 0 18px ${brand}80`;
      el.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
      destMarker.current = new mapboxgl.Marker({ element: el, anchor: "center" })
        .setLngLat([destination.longitude!, destination.latitude!])
        .addTo(map);
    } else {
      destMarker.current.setLngLat([destination.longitude!, destination.latitude!]);
    }
  }, [hasDestination, destination.latitude, destination.longitude]);

  // The technician, rotated to their heading.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !activeFix) return;
    const brand = brandColor();
    if (!techEl.current) {
      const el = document.createElement("div");
      el.style.cssText = "width:40px;height:40px;display:flex;align-items:center;justify-content:center";
      el.innerHTML =
        `<div class="tech-arrow" style="width:34px;height:34px;border-radius:999px;background:${brand};` +
        `display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 6px ${brand}2e,0 0 22px ${brand}99">` +
        '<svg id="heading" width="18" height="18" viewBox="0 0 24 24" fill="#050d12" ' +
        'style="transform:rotate(' + (activeFix.heading ?? 0) + 'deg)"><path d="M12 2 21 21 12 16 3 21Z"/></svg></div>';
      techEl.current = el;
      techMarker.current = new mapboxgl.Marker({ element: el, anchor: "center" })
        .setLngLat([activeFix.longitude, activeFix.latitude])
        .addTo(map);
    } else {
      slideMarker(techMarker.current, [activeFix.longitude, activeFix.latitude]);
      const arrow = techEl.current.querySelector<SVGElement>("#heading");
      if (arrow) arrow.style.transform = `rotate(${activeFix.heading ?? 0}deg)`;
    }
  }, [activeFix?.latitude, activeFix?.longitude, activeFix?.heading, activeFix]);

  // Route line — the routed road when routing answered, a beeline otherwise.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !hasDestination) return;
    const source = map.getSource("route") as mapboxgl.GeoJSONSource | undefined;
    const coordinates = routeGeometry && routeGeometry.length > 1
      ? routeGeometry
      : activeFix
        ? [
            [activeFix.longitude, activeFix.latitude] as [number, number],
            [destination.longitude!, destination.latitude!] as [number, number],
          ]
        : null;
    if (!source || !coordinates) return;
    source.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });

    if (!fitted.current) {
      const bounds = coordinates.reduce(
        (acc, coord) => acc.extend(coord),
        new mapboxgl.LngLatBounds(coordinates[0], coordinates[0])
      );
      map.fitBounds(bounds, { padding: { top: 70, bottom: 70, left: 50, right: 50 }, duration: 900 });
      fitted.current = true;
    }
  }, [ready, hasDestination, routeGeometry, activeFix?.latitude, activeFix?.longitude, destination.latitude, destination.longitude, activeFix, liveFix]);

  if (!MAPBOX_TOKEN) {
    return (
      <div
      className={
        fill
          ? "flex h-full flex-col items-center justify-center gap-2 bg-[#050d12] px-8 pt-32 pb-28 text-center"
          : "flex h-56 flex-col items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#050d12] px-6 text-center"
      }
    >
        <MapPin className="h-5 w-5 text-primary" />
        <p className="text-[10px] font-black uppercase tracking-widest text-white/60">
          Map tiles are not configured
        </p>
        <p className="text-[11px] text-white/40">
          {destination.label || "No address on this job"} — use Navigate to open your maps app.
        </p>
      </div>
    );
  }

  return (
    <div
      className={
        fill
          ? "absolute inset-0 overflow-hidden"
          : "relative h-[46vh] min-h-[280px] overflow-hidden rounded-2xl border border-white/10"
      }
    >
      <div ref={containerRef} className="absolute inset-0" />
      {arrived && !fill && (
        <div className="absolute left-3 top-3 rounded-full bg-emerald-400/90 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-[#050d12]">
          On site
        </div>
      )}
    </div>
  );
}

export default TechJobMap;
