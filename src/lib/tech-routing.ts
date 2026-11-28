/**
 * Driving route between two points, for the customer map and the technician app.
 *
 * Mapbox Directions with live traffic, when a public token is configured. The
 * straight-line estimate used by the callers is only a fallback: a road route can
 * easily be twice the crow-flies distance, so a caller must label which one it
 * used. A short timeout keeps a slow routing service from stalling a poll.
 *
 * Server-side only: it reads the token and makes an outbound request.
 */
export async function routeToAddress(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number
): Promise<{ durationSeconds: number; distanceMiles: number; geometry: [number, number][] | null } | null> {
  const token = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || "";
  if (!token) return null;

  const url =
    `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/` +
    `${fromLon},${fromLat};${toLon},${toLat}` +
    `?geometries=geojson&overview=full&access_token=${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      routes?: Array<{ duration?: number; distance?: number; geometry?: { coordinates?: [number, number][] } }>;
    };
    const route = json.routes?.[0];
    if (!route?.duration || !route.distance) return null;
    return {
      durationSeconds: Math.round(route.duration),
      distanceMiles: Math.round((route.distance / 1609.34) * 100) / 100,
      geometry: route.geometry?.coordinates ?? null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
