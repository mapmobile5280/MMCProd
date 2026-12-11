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
  /**
   * The last traffic re-price of a drive already in progress.
   *
   * It carries the drive time for the rest of the frozen line as of `atMiles`,
   * so the line the crew was given never moves under the customer while the ETA
   * still follows today's traffic.
   */
  repriced?: {
    at: string;
    atMiles: number;
    durationSeconds: number;
    durationTypicalSeconds?: number | null;
    trafficDelaySeconds?: number | null;
  } | null;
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
 * How far along the route the technician is, and how far off it.
 *
 * A GPS fix almost never sits exactly on the polyline, so it is projected onto
 * the nearest segment instead of matched to the nearest vertex: a vertex match
 * jumps a whole block at every corner and the car would skip the turn.
 */
export function projectOnRoute(
  geometry: [number, number][] | null | undefined,
  fix: { latitude: number; longitude: number } | null | undefined
): { miles: number; offsetMiles: number; index: number } | null {
  if (!geometry || geometry.length < 2 || !fix) return null;
  const point: [number, number] = [fix.longitude, fix.latitude];
  const cumulative = cumulativeMiles(geometry);

  let best = Number.POSITIVE_INFINITY;
  let bestMiles = 0;
  let bestIndex = 1;
  for (let i = 1; i < geometry.length; i += 1) {
    const a = geometry[i - 1];
    const b = geometry[i];
    const t = projectOnSegment(a, b, point);
    const projected: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const off = segmentMiles(projected, point);
    if (off < best) {
      best = off;
      bestMiles = cumulative[i - 1] + (cumulative[i] - cumulative[i - 1]) * t;
      bestIndex = i;
    }
  }
  return { miles: bestMiles, offsetMiles: best, index: bestIndex };
}

/**
 * The point on the line the technician is actually at.
 *
 * A GPS fix rarely sits on the road centreline, and a car that is drawn at its
 * raw fix hops sideways off the drawn route at every corner and parking lot.
 * The crew is told to follow the line, so the marker is placed on the nearest
 * point of that line — unless the fix is clearly somewhere else (a detour, a
 * wrong turn), where the raw position is the only truthful answer.
 */
export function snapToRoute(
  geometry: [number, number][] | null | undefined,
  fix: { latitude: number; longitude: number } | null | undefined,
  maxOffsetMiles = 0.3
): { latitude: number; longitude: number; offsetMiles: number } | null {
  if (!geometry || geometry.length < 2 || !fix) return null;
  const point: [number, number] = [fix.longitude, fix.latitude];

  let best = Number.POSITIVE_INFINITY;
  let bestPoint: [number, number] | null = null;
  for (let i = 1; i < geometry.length; i += 1) {
    const a = geometry[i - 1];
    const b = geometry[i];
    const t = projectOnSegment(a, b, point);
    const projected: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const off = segmentMiles(projected, point);
    if (off < best) {
      best = off;
      bestPoint = projected;
    }
  }

  if (!bestPoint || best > maxOffsetMiles) return null;
  return { latitude: bestPoint[1], longitude: bestPoint[0], offsetMiles: best };
}

/**
 * A point a number of miles along the line — used to move the dev joystick's car
 * forward along the route it is meant to follow.
 */
export function pointAtMiles(
  geometry: [number, number][] | null | undefined,
  miles: number
): { latitude: number; longitude: number } | null {
  if (!geometry || geometry.length < 2) return null;
  const cumulative = cumulativeMiles(geometry);
  const total = cumulative[cumulative.length - 1];
  if (!(total > 0)) return null;
  const target = Math.min(total, Math.max(0, miles));

  for (let i = 1; i < geometry.length; i += 1) {
    if (cumulative[i] >= target) {
      const span = cumulative[i] - cumulative[i - 1] || 1;
      const t = (target - cumulative[i - 1]) / span;
      const a = geometry[i - 1];
      const b = geometry[i];
      return { latitude: a[1] + (b[1] - a[1]) * t, longitude: a[0] + (b[0] - a[0]) * t };
    }
  }
  const last = geometry[geometry.length - 1];
  return { latitude: last[1], longitude: last[0] };
}

/** Length of a polyline in miles. */
export function routeMiles(geometry: [number, number][] | null | undefined): number {
  if (!geometry || geometry.length < 2) return 0;
  const cumulative = cumulativeMiles(geometry);
  return cumulative[cumulative.length - 1];
}

function segmentMiles(a: [number, number], b: [number, number]): number {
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
 * How far along the plan the technician is.
 *
 * Measured by projection onto the line, not by nearest vertex, and refused when
 * the fix is not near the line at all: a car on a different street would
 * otherwise be pinned to whichever vertex happened to be closest — which reads
 * as "no distance covered" and freezes the ETA for the rest of the drive.
 */
export const OFF_ROUTE_MILES = 0.15;

export function routeProgress(
  geometry: [number, number][] | null | undefined,
  fix: { latitude: number; longitude: number } | null | undefined
): RouteProgress | null {
  if (!geometry || geometry.length < 2 || !fix) return null;
  const projection = projectOnRoute(geometry, fix);
  if (!projection) return null;
  if (projection.offsetMiles > OFF_ROUTE_MILES) return null;

  const total = routeMiles(geometry);
  if (total <= 0) return null;
  const driven = Math.min(total, Math.max(0, projection.miles));

  return {
    index: projection.index,
    milesDriven: Math.round(driven * 100) / 100,
    milesRemaining: Math.round((total - driven) * 100) / 100,
    fraction: Math.min(1, Math.max(0, driven / total)),
  };
}

/**
 * Drive time left on a frozen plan, in seconds.
 *
 * A re-price holds the traffic-priced time for the rest of the line as of the
 * mile it was priced at, so the remaining minutes shrink along the road instead
 * of restarting at the last refresh. Without one, the plan's own duration is
 * shared out by the fraction of the route still to drive.
 */
export function planRemainingSeconds(
  plan: RoutePlan,
  progress: RouteProgress | null
): number | null {
  if (!progress) return plan.durationSeconds > 0 ? plan.durationSeconds : null;

  const total = routeMiles(plan.geometry) || plan.distanceMiles;
  const repriced = plan.repriced;
  if (repriced && total > repriced.atMiles + 0.01) {
    const share = (progress.milesDriven - repriced.atMiles) / (total - repriced.atMiles);
    return Math.max(30, Math.round(repriced.durationSeconds * (1 - Math.min(1, Math.max(0, share)))));
  }
  if (!(plan.durationSeconds > 0)) return null;
  return Math.max(30, Math.round(plan.durationSeconds * (1 - progress.fraction)));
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
    repriced: (() => {
      const value = raw.repriced as Record<string, unknown> | null | undefined;
      if (!value || typeof value !== "object") return null;
      const atMiles = Number(value.atMiles);
      const durationSeconds = Number(value.durationSeconds);
      if (!Number.isFinite(atMiles) || !Number.isFinite(durationSeconds)) return null;
      return {
        at: typeof value.at === "string" ? value.at : "",
        atMiles,
        durationSeconds: Math.round(durationSeconds),
        durationTypicalSeconds: optionalSeconds(value.durationTypicalSeconds),
        trafficDelaySeconds: optionalSeconds(value.trafficDelaySeconds),
      };
    })(),
  };
}

/** "3.2 mi · 9 min", the shape both the crew and the customer read. */
export function describePlan(plan: { distanceMiles: number; durationSeconds: number }): string {
  const minutes = Math.max(1, Math.round(plan.durationSeconds / 60));
  return `${plan.distanceMiles.toFixed(1)} mi · ${minutes} min`;
}
