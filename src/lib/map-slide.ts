import type mapboxgl from "mapbox-gl";

/**
 * Slides a marker towards a new position instead of teleporting it.
 *
 * Positions arrive every few seconds; moving the marker straight to each one
 * reads as a hop. Interpolating over roughly the poll gap makes the same data
 * look like continuous driving. The marker never overshoots the target, so the
 * car is never drawn somewhere the technician has not been.
 */
export function slideMarker(
  marker: mapboxgl.Marker | null,
  to: [number, number],
  durationMs = 3_600
) {
  if (!marker) return;

  const from = marker.getLngLat();
  if (!from) {
    marker.setLngLat(to);
    return;
  }

  const [toLng, toLat] = to;
  const dLng = toLng - from.lng;
  const dLat = toLat - from.lat;

  // Below a few metres the hop is invisible; skip the animation work.
  if (Math.abs(dLng) < 0.00002 && Math.abs(dLat) < 0.00002) {
    marker.setLngLat(to);
    return;
  }

  if (typeof requestAnimationFrame === "undefined") {
    marker.setLngLat(to);
    return;
  }

  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min((now - start) / durationMs, 1);
    marker.setLngLat([from.lng + dLng * t, from.lat + dLat * t]);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
