/**
 * Driving route between two points, for the customer map and the technician app.
 *
 * Two providers, in order of preference:
 *   1. Mapbox Directions with live traffic, quoted for a given departure time.
 *      The server uses MAPBOX_ACCESS_TOKEN when it is set, so the routing key
 *      can be a server-only secret and rotated without a rebuild; the public
 *      NEXT_PUBLIC_ token is accepted as well for existing deployments.
 *   2. The public OSRM demo server, which needs no key and returns real road
 *      geometry, though not traffic (it is also unreachable from some hosts).
 *      The straight line stays only for the case where both fail.
 *
 * The straight-line estimate used by the callers stays as the last resort: a road
 * route can easily be twice the crow-flies distance, so a caller must label which
 * one it used. Short timeouts keep a slow routing service from stalling a poll.
 *
 * Server-side only: it makes outbound requests.
 */
import type { RoutePlan, RouteSource } from "@/lib/route-plan";

type Routed = {
  durationSeconds: number;
  distanceMiles: number;
  geometry: [number, number][] | null;
  source: RouteSource;
  /** Drive time without congestion, when the provider reports it. */
  durationTypicalSeconds?: number | null;
  /** Extra seconds the current traffic adds on top of the typical drive. */
  trafficDelaySeconds?: number | null;
};

/** A polyline long enough to look right, short enough to store and poll. */
function thin(coordinates: [number, number][], limit = 240): [number, number][] {
  if (coordinates.length <= limit) return coordinates;
  const step = Math.ceil(coordinates.length / limit);
  const kept = coordinates.filter((_, index) => index % step === 0);
  const last = coordinates[coordinates.length - 1];
  const tail = kept[kept.length - 1];
  if (!tail || tail[0] !== last[0] || tail[1] !== last[1]) kept.push(last);
  return kept;
}

/**
 * A departure Mapbox will accept.
 *
 * `toISOString()` emits milliseconds (`...T06:05:12.345Z`), which Directions
 * rejects with a 422 for `depart_at`; its accepted forms end at whole seconds.
 * Getting this wrong silently downgraded every traffic-aware route to the
 * keyless fallback.
 */
function directionsTimestamp(date: Date): string {
  return date.toISOString().replace(/\.\d+Z$/, "Z");
}

async function fetchJson(url: string, timeoutMs: number): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function routeToAddress(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
  departAt: Date = new Date()
): Promise<Routed | null> {
  const token =
    process.env.MAPBOX_ACCESS_TOKEN ||
    process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN ||
    "";
  if (!token) return null;

  // `depart_at` is what makes driving-traffic mean something: the same road at
  // 8am and at 2pm are different drives, and Mapbox prices the route with the
  // traffic predicted for that moment rather than an average speed.
  const url =
    `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/` +
    `${fromLon},${fromLat};${toLon},${toLat}` +
    `?geometries=geojson&overview=full&depart_at=${encodeURIComponent(directionsTimestamp(departAt))}` +
    `&access_token=${token}`;

  const json = await fetchJson(url, 3500);
  const route = json?.routes?.[0];
  if (!route?.duration || !route.distance) return null;

  const typical = Number.isFinite(Number(route.duration_typical))
    ? Math.round(Number(route.duration_typical))
    : null;
  const coordinates = (route.geometry?.coordinates ?? []) as [number, number][];
  return {
    durationSeconds: Math.round(route.duration),
    distanceMiles: Math.round((route.distance / 1609.34) * 100) / 100,
    geometry: coordinates.length > 1 ? thin(coordinates) : null,
    source: "mapbox",
    durationTypicalSeconds: typical,
    trafficDelaySeconds: typical === null ? null : Math.max(0, Math.round(route.duration) - typical),
  };
}

/** Whether a provider that knows about traffic (and so can be re-priced) exists. */
export function hasTrafficProvider(): boolean {
  return Boolean(process.env.MAPBOX_ACCESS_TOKEN || process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN);
}

/**
 * How long the keyless router stays benched after a failure.
 *
 * Its demo server refuses datacenter traffic, so every poll from the deployed
 * app used to spend the full request timeout discovering that again. One failure
 * benches it for a while, which keeps the straight-line fallback instant.
 */
const OSRM_COOLDOWN_MS = 10 * 60 * 1000;
let osrmDownUntil = 0;

/** Road route from the public OSRM demo server; no key required. */
export async function routeViaOsrm(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number
): Promise<Routed | null> {
  if (Date.now() < osrmDownUntil) return null;

  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${fromLon},${fromLat};${toLon},${toLat}` +
    `?overview=full&geometries=geojson&alternatives=false&steps=false`;

  const json = await fetchJson(url, 3500);
  if (!json) {
    osrmDownUntil = Date.now() + OSRM_COOLDOWN_MS;
    return null;
  }
  if (json.code && json.code !== "Ok") return null;
  const route = json?.routes?.[0];
  if (!route?.duration || !route.distance) return null;

  const coordinates = (route.geometry?.coordinates ?? []) as [number, number][];
  return {
    durationSeconds: Math.round(route.duration),
    distanceMiles: Math.round((route.distance / 1609.34) * 100) / 100,
    geometry: coordinates.length > 1 ? thin(coordinates) : null,
    source: "osrm",
  };
}

/**
 * The route dispatch hands a technician when they head out. Frozen into the job
 * so the customer watches the same line the crew was told to follow.
 */
export async function planRoute(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
  departAt: Date = new Date()
): Promise<RoutePlan | null> {
  const routed =
    (await routeToAddress(fromLat, fromLon, toLat, toLon, departAt)) ??
    (await routeViaOsrm(fromLat, fromLon, toLat, toLon));

  if (!routed?.geometry || routed.geometry.length < 2) return null;

  return {
    ...routed,
    geometry: routed.geometry,
    plannedAt: new Date().toISOString(),
    departAt: departAt.toISOString(),
    from: { latitude: fromLat, longitude: fromLon },
  };
}
