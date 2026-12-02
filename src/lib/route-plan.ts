/**
 * The route the technician is given for a job, and how far along it they are.
 *
 * Safe on both sides of the wire. The dispatcher freezes a plan when the tech
 * heads out, the customer map draws exactly that line, and the progress maths
 * here turns the live GPS fix into "how much of the given route is behind them".
 *
 * Freezing the line matters: recomputing a route from the moving car on every
 * poll makes the road wiggle under the customer's eyes and disagree with the
 * turn the technician was told to take.
 */

export type RouteSource = "mapbox" | "osrm" | "straight";

export type RoutePlan = {
  /** [lon, lat] pairs, ready for a GeoJSON LineString. */
  geometry: [number, number][];
  distanceMiles: number;
  durationSeconds: number;
  source: RouteSource;
  /** When the technician was handed this route. */
  plannedAt: string;
  /** Where the route starts, so a stale plan can be spotted. */
  from: { latitude: number; longitude: number };
  /** The departure the traffic model was asked about. */
  departAt?: string | null;
  /** Drive time without congestion, when the provider reports it. */
  durationTypicalSeconds?: number | null;
  /** Seconds the traffic at that departure adds to the typical drive. */
  trafficDelaySeconds?: number | null;
};

/** Where the technician is along the plan, in the plan's own units. */
export type RouteProgress = {
  /** Index of the plan vertex nearest the current fix. */
  index: number;
  milesDriven: number;
  milesRemaining: number;
  /** 0 → just left, 1 → at the address. */
  fraction: number;
};

const EARTH_RADIUS_MILES = 3958.8;

/** Compass bearing of a segment, for pointing the car down the road. */
export function bearingDegrees(a: [number, number], b: [number, number]): number {
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const dLon = ((b[0] - a[0]) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Cumulative miles at each vertex of the line. */
function cumulativeMiles(geometry: [number, number][]): number[] {
  const cumulative = [0];
  for (let i = 1; i < geometry.length; i += 1) {
    cumulative.push(cumulative[i - 1] + segmentMiles(geometry[i - 1], geometry[i]));
  }
  return cumulative;
}

/** Where along the segment the point projects, as 0 → start, 1 → end. */
function projectOnSegment(
  a: [number, number],
  b: [number, number],
  p: [number, number]
): number {
  // Local equirectangular flattening: over one route segment in one city this is
  // far below GPS noise, and it keeps the projection to plain arithmetic.
  const scale = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  const ax = a[0] * scale;
  const bx = b[0] * scale;
  const px = p[0] * scale;
  const dx = bx - ax;
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return 0;
  const t = ((px - ax) * dx + (p[1] - a[1]) * dy) / lengthSquared;
  return Math.min(1, Math.max(0, t));
}

/**
 * How far along the route the technician is.
 *
 * A GPS fix almost never sits exactly on the polyline, so it is projected onto
 * the nearest segment instead of matched to the nearest vertex: a vertex match
 * jumps a whole block at every corner and the car would skip the turn.
 */
export function milesAlongRoute(
  geometry: [number, number][] | null | undefined,
  fix: { latitude: number; longitude: number } | null | undefined
): number | null {
  if (!geometry || geometry.length < 2 || !fix) return null;
  const point: [number, number] = [fix.longitude, fix.latitude];
  const cumulative = cumulativeMiles(geometry);

  let best = Number.POSITIVE_INFINITY;
  let bestMiles = 0;
  for (let i = 1; i < geometry.length; i += 1) {
    const a = geometry[i - 1];
    const b = geometry[i];
    const t = projectOnSegment(a, b, point);
    const projected: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const off = segmentMiles(projected, point);
    if (off < best) {
      best = off;
      bestMiles = cumulative[i - 1] + (cumulative[i] - cumulative[i - 1]) * t;
    }
  }
  return bestMiles;
}

/** The point and heading a given distance along the route. */
export function pointAlongRoute(
  geometry: [number, number][] | null | undefined,
  miles: number
): { point: [number, number]; bearing: number } | null {
  if (!geometry || geometry.length < 2) return null;
  const cumulative = cumulativeMiles(geometry);
  const total = cumulative[cumulative.length - 1];
  if (!(total > 0)) return null;

  const target = Math.min(total, Math.max(0, miles));
  let index = 1;
  while (index < cumulative.length - 1 && cumulative[index] < target) index += 1;

  const startMiles = cumulative[index - 1];
  const endMiles = cumulative[index];
  const t = endMiles > startMiles ? (target - startMiles) / (endMiles - startMiles) : 0;
  const a = geometry[index - 1];
  const b = geometry[index] ?? a;

  return {
    point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    bearing: bearingDegrees(a, b),
  };
}

export function segmentMiles(a: [number, number], b: [number, number]): number {
  const [lon1, lat1] = a;
  const [lon2, lat2] = b;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_MILES * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Distance along the plan, measured to the nearest vertex rather than to the
 * nearest segment: a polyline from a routing service already has a vertex every
 * few metres, so the extra projection maths would buy nothing a customer could
 * see.
 */
export function routeProgress(
  geometry: [number, number][] | null | undefined,
  fix: { latitude: number; longitude: number } | null | undefined
): RouteProgress | null {
  if (!geometry || geometry.length < 2 || !fix) return null;

  const point: [number, number] = [fix.longitude, fix.latitude];
  let index = 0;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < geometry.length; i += 1) {
    const miles = segmentMiles(geometry[i], point);
    if (miles < best) {
      best = miles;
      index = i;
    }
  }

  let driven = 0;
  let total = 0;
  for (let i = 1; i < geometry.length; i += 1) {
    const miles = segmentMiles(geometry[i - 1], geometry[i]);
    total += miles;
    if (i <= index) driven += miles;
  }
  if (total <= 0) return null;

  return {
    index,
    milesDriven: Math.round(driven * 100) / 100,
    milesRemaining: Math.round((total - driven) * 100) / 100,
    fraction: Math.min(1, Math.max(0, driven / total)),
  };
}

/** The part of the plan already behind the technician, for the dimmed layer. */
export function drivenGeometry(
  geometry: [number, number][] | null | undefined,
  progress: RouteProgress | null | undefined
): [number, number][] | null {
  if (!geometry || geometry.length < 2 || !progress || progress.index < 1) return null;
  return geometry.slice(0, progress.index + 1);
}

/**
 * Narrow a stored `bookings.metadata.route_plan` back into a plan. Anything that
 * no longer parses is treated as "no plan", which falls the caller back to a
 * live route instead of drawing a line from half-valid data.
 */
export function readRoutePlan(value: unknown): RoutePlan | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const points: [number, number][] = [];
  if (Array.isArray(raw.geometry)) {
    for (const point of raw.geometry) {
      if (!Array.isArray(point) || point.length < 2) continue;
      const lon = Number(point[0]);
      const lat = Number(point[1]);
      if (Number.isFinite(lon) && Number.isFinite(lat)) points.push([lon, lat]);
    }
  }
  if (points.length < 2) return null;

  const from = (raw.from || {}) as Record<string, unknown>;
  const source =
    raw.source === "mapbox" ? "mapbox" : raw.source === "osrm" ? "osrm" : "straight";

  const optionalSeconds = (value: unknown) =>
    Number.isFinite(Number(value)) && value !== null && value !== undefined
      ? Math.round(Number(value))
      : null;

  return {
    geometry: points,
    distanceMiles: Number(raw.distanceMiles) || 0,
    durationSeconds: Number(raw.durationSeconds) || 0,
    source,
    plannedAt: typeof raw.plannedAt === "string" ? raw.plannedAt : "",
    from: { latitude: Number(from.latitude) || 0, longitude: Number(from.longitude) || 0 },
    departAt: typeof raw.departAt === "string" ? raw.departAt : null,
    durationTypicalSeconds: optionalSeconds(raw.durationTypicalSeconds),
    trafficDelaySeconds: optionalSeconds(raw.trafficDelaySeconds),
  };
}

/** "3.2 mi · 9 min", the shape both the crew and the customer read. */
export function describePlan(plan: { distanceMiles: number; durationSeconds: number }): string {
  const minutes = Math.max(1, Math.round(plan.durationSeconds / 60));
  return `${plan.distanceMiles.toFixed(1)} mi · ${minutes} min`;
}
