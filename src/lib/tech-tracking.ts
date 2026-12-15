/**
 * Shared maths and shapes for live technician tracking.
 *
 * Safe on both sides of the wire: the API builds a TrackingPayload, the customer
 * map renders one. No server-only imports live here.
 *
 * The numbers mirror how ride-hailing apps behave at small scale:
 *   - a GPS fix is "live" for two minutes, after which it is shown as stale
 *     rather than pretending the tech is still there;
 *   - arrival is a geofence, not a button: inside ARRIVAL_RADIUS_MILES the tech is
 *     on site;
 *   - ETA is distance at an urban average speed plus a short buffer, because
 *     straight-line distance alone flatters a cross-town route.
 */

/**
 * Arrival geofence. 0.08 mi is ~129 m, matching ServiceTitan's 125 m auto-arrive
 * radius: close enough that "arrived" means at the address, loose enough that a
 * phone GPS fix in a parking lot still triggers it.
 */
export const ARRIVAL_RADIUS_MILES = 0.08;

/**
 * The radius the technician's own "I've arrived" button accepts.
 *
 * Looser than the automatic fence on purpose: the button is a human saying they
 * are at the address, and a phone fix on a driveway can read 150 m off. The
 * customer's "on site" still comes from the tighter fence, or from the phase
 * once the crew has pressed the button.
 */
export const ARRIVAL_BUTTON_RADIUS_MILES = 0.25;

/** The moving ring drawn around the technician on the customer map. */
export const TECH_RING_RADIUS_MILES = 0.35;

/** A fix older than this is shown as stale instead of live. */
export const FIX_LIVE_SECONDS = 120;

/**
 * How long a drive may stay in "en route" before its tracking session is
 * treated as stale metadata (a demo row or a job nobody closed out). Legit
 * drives open at most 2 hours before the appointment and finish on arrival; a
 * four-hour window covers a long cross-town run with room to spare.
 */
export const EN_ROUTE_MAX_SECONDS = 4 * 60 * 60;

/**
 * While the technician is driving to a job, no movement for this long ends the
 * live view with an explicit error instead of a countdown that never changes.
 */
export const STALL_SECONDS = 120;

/** Movement of at least this many metres counts as the vehicle moving. */
export const MOVEMENT_MIN_METERS = 30;

/**
 * Customer card refresh, and the tracking map refresh while it is open.
 * The card polls every 30 seconds so its state, last update and ETA stay in
 * step with the drive; the map polls every 15 seconds plus its 4-second fix
 * loop. Both are fast enough to show the two-minute stall error promptly.
 */
export const CARD_POLL_MS = 30_000;
export const MAP_POLL_MS = 15_000;

/**
 * The public tracking link's payload cadence. Faster than the signed-in card on
 * purpose: a customer who opened a text-message link is watching this one job,
 * not a dashboard, so its ETA is refreshed every half minute.
 */
export const PUBLIC_TRACK_POLL_MS = 30_000;

/** Urban surface-street average used for the approximate ETA. */
export const ETA_AVERAGE_MPH = 28;
export const ETA_BUFFER_MINUTES = 3;

const EARTH_RADIUS_MILES = 3958.8;

export function distanceMiles(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_MILES * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Approximate driving minutes for a straight-line distance. */
export function etaMinutes(miles: number): number {
  if (!Number.isFinite(miles) || miles < 0) return 0;
  const driving = (miles / ETA_AVERAGE_MPH) * 60;
  return Math.max(1, Math.round(driving + ETA_BUFFER_MINUTES));
}

/**
 * The travel numbers a tracking payload publishes: distance left, minutes left,
 * and when the technician is expected at the address.
 *
 * Arrival is one decision, not three. A frozen route plan still holds drive time
 * after the vehicle reaches the address, so computing the ETA and the arrival
 * flag separately let a payload say "on site" and "3 min away" at the same
 * time — the customer then has no way to tell which half is true. Once the
 * technician is arrived there is nothing left to drive, so both numbers are
 * zero and the arrival stamp is now.
 */
export function travelEstimate({
  arrived,
  remainingSeconds,
  remainingMiles,
  straightMiles,
  now = Date.now(),
  anchorAt,
}: {
  arrived: boolean;
  /** Seconds left along the planned route, when a plan is on file. */
  remainingSeconds: number | null;
  /** Miles left along that plan or live route. */
  remainingMiles: number | null;
  /** Straight-line miles to the address, the last-resort measure. */
  straightMiles: number | null;
  now?: number;
  /**
   * When the latest position fix was recorded. The arrival stamp is measured
   * from this moment, not from "now": polling the same stopped car then leaves
   * the same target on the clock instead of resetting the minutes every poll.
   */
  anchorAt?: string | null;
}): { distanceMiles: number | null; etaMinutes: number | null; arrivalAt: string | null } {
  if (arrived) {
    return { distanceMiles: 0, etaMinutes: 0, arrivalAt: new Date(now).toISOString() };
  }

  const minutes =
    remainingSeconds !== null
      ? Math.max(1, Math.ceil(remainingSeconds / 60))
      : straightMiles === null
        ? null
        : etaMinutes(straightMiles);
  const parsedAnchor = anchorAt ? new Date(anchorAt).getTime() : NaN;
  const base = Number.isFinite(parsedAnchor) ? Math.min(parsedAnchor, now) : now;
  const seconds = remainingSeconds !== null ? remainingSeconds : minutes === null ? null : minutes * 60;

  return {
    distanceMiles: remainingMiles ?? straightMiles,
    etaMinutes: minutes,
    arrivalAt: seconds === null ? null : new Date(base + seconds * 1000).toISOString(),
  };
}

/** Where the vehicle was last seen to move, stored on the job metadata. */
export type TrackAnchor = {
  latitude?: number | null;
  longitude?: number | null;
  /** ISO time the vehicle last moved to this point (or started the drive). */
  at?: string | null;
};

export type TrackingState = "scheduled" | "live" | "stalled" | "arrived" | "closed";

export type TrackingStatus = {
  /** Lifecycle of the tracking session. */
  state: TrackingState;
  /** True only while the live map may be shown. */
  active: boolean;
  /** Customer-facing reason when tracking paused with an error. */
  error: string | null;
  /** Headline for the card and sheet. */
  label: string;
};

/**
 * One decision for the whole tracking surface.
 *
 * Live tracking exists only while a technician is deployed on the drive: the
 * job must be in the `en_route` phase, with an `en_route_at` from this drive,
 * and the vehicle must still be reporting movement. Before that the customer
 * sees the scheduled state; on arrival the map closes; and more than two
 * minutes without a fresh fix or any movement turns into an explicit error
 * instead of a stale "on the way" countdown.
 */
export function trackingStatus({
  phase,
  status,
  enRouteAt,
  fixUpdatedAt,
  anchorAt,
  arrivedByDistance = false,
  now = Date.now(),
}: {
  phase?: string | null;
  status?: string | null;
  enRouteAt?: string | null;
  fixUpdatedAt?: string | null;
  anchorAt?: string | null;
  arrivedByDistance?: boolean;
  now?: number;
}): TrackingStatus {
  const p = String(phase || "").toLowerCase();
  const s = String(status || "").toLowerCase();

  if (s === "cancelled") {
    return { state: "closed", active: false, error: null, label: "Cancelled" };
  }
  if (s === "completed" || p === "completed") {
    return { state: "closed", active: false, error: null, label: "Installation complete" };
  }
  if (p === "in_progress") {
    return { state: "arrived", active: false, error: null, label: "Installation in progress" };
  }
  if (p === "arrived" || arrivedByDistance) {
    return { state: "arrived", active: false, error: null, label: "Technician has arrived" };
  }

  const enMs = enRouteAt ? new Date(enRouteAt).getTime() : NaN;
  const inDrive = p === "en_route" && Number.isFinite(enMs) && now - enMs <= EN_ROUTE_MAX_SECONDS * 1000;
  if (!inDrive) {
    return {
      state: "scheduled",
      active: false,
      error: null,
      label: p === "assigned" || p === "accepted" ? "Technician assigned" : "Scheduled",
    };
  }

  const fixMs = fixUpdatedAt ? new Date(fixUpdatedAt).getTime() : NaN;
  if (!Number.isFinite(fixMs)) {
    if (Number.isFinite(enMs) && now - enMs > STALL_SECONDS * 1000) {
      return {
        state: "stalled",
        active: false,
        error: "No location from the technician for more than 2 minutes.",
        label: "Location unavailable",
      };
    }
    return { state: "live", active: true, error: null, label: "Technician on the way" };
  }
  if (now - fixMs > STALL_SECONDS * 1000) {
    return {
      state: "stalled",
      active: false,
      error: "The technician's location has not updated for more than 2 minutes.",
      label: "Location not updating",
    };
  }

  const anchorMs = anchorAt ? new Date(anchorAt).getTime() : NaN;
  if (Number.isFinite(anchorMs) && now - anchorMs > STALL_SECONDS * 1000) {
    return {
      state: "stalled",
      active: false,
      error: "The technician's vehicle has not moved for more than 2 minutes.",
      label: "Vehicle not moving",
    };
  }

  return { state: "live", active: true, error: null, label: "Technician on the way" };
}

export function fixAgeSeconds(updatedAt: string | null | undefined): number | null {
  if (!updatedAt) return null;
  const then = new Date(updatedAt).getTime();
  if (!Number.isFinite(then)) return null;
  return Math.max(0, Math.round((Date.now() - then) / 1000));
}

export function fixIsStale(updatedAt: string | null | undefined): boolean {
  const age = fixAgeSeconds(updatedAt);
  return age === null ? true : age > FIX_LIVE_SECONDS;
}

export function formatFixAge(updatedAt: string | null | undefined): string {
  const age = fixAgeSeconds(updatedAt);
  if (age === null) return "no signal yet";
  if (age < 45) return "just now";
  if (age < 90) return "1 min ago";
  const minutes = Math.round(age / 60);
  return `${minutes} min ago`;
}

/** A GeoJSON ring approximating a circle — used for both geofences. */
export function circlePolygon(
  longitude: number,
  latitude: number,
  radiusMiles: number,
  steps = 64
): GeoJSON.Feature<GeoJSON.Polygon> {
  const latDelta = radiusMiles / 69;
  const lonDelta =
    radiusMiles / (69 * Math.max(0.15, Math.cos((latitude * Math.PI) / 180)));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    ring.push([
      longitude + Math.cos(angle) * lonDelta,
      latitude + Math.sin(angle) * latDelta,
    ]);
  }
  return {
    type: "Feature",
    properties: {},
    geometry: { type: "Polygon", coordinates: [ring] },
  };
}

/** Seconds left until an arrival timestamp, for the live countdown. */
export function secondsUntil(arrivalAt: string | null | undefined, now = Date.now()): number | null {
  if (!arrivalAt) return null;
  const target = new Date(arrivalAt).getTime();
  if (!Number.isFinite(target)) return null;
  return Math.max(0, Math.round((target - now) / 1000));
}

/** "Arriving now", "1 min" or "12 min", from a second count. */
export function formatCountdown(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds <= 60) return "Arriving now";
  return `${Math.ceil(seconds / 60)} min`;
}

/**
 * What the technician's own job screen needs: the same route and arrival maths
 * the customer sees, plus the job details only the crew may read.
 */
export type TechJobPayload = {
  bookingId: string;
  status: string;
  phase: string | null;
  phaseLabel: string;
  customer: { name: string | null; phone: string | null };
  destination: { latitude: number | null; longitude: number | null; label: string | null };
  service: string | null;
  vehicle: string | null;
  appointment: { date: string | null; window: string | null };
  tech: { id: string; name: string; mapId: string | null };
  fix: TrackingPayload["fix"];
  distanceMiles: number | null;
  etaMinutes: number | null;
  arrivalAt: string | null;
  route: TrackingPayload["route"];
  /** How far along the given route the technician is. */
  progress: TrackingPayload["progress"];
  arrived: boolean;
  canStart: boolean;
  completed: boolean;
};

export type TrackingTech = {
  id: string;
  name: string;
  mapId: string | null;
  phone: string | null;
  initials: string;
  /** One personal line about the crew member, shown on the customer's map. */
  funFact: string | null;
};

export type TrackingFix = {
  latitude: number;
  longitude: number;
  heading: number | null;
  speedMps: number | null;
  accuracyM: number | null;
  updatedAt: string;
  ageSeconds: number;
  stale: boolean;
};

export type TrackingEvent = {
  action: string | null;
  at: string | null;
  summary: string;
};

export type TrackingPayload = {
  bookingId: string;
  status: string;
  phase: string | null;
  /** Paid and scheduled, but no technician has claimed it yet. */
  waitingForTech: boolean;
  appointment: { date: string | null; window: string | null; day: string | null };
  destination: { latitude: number | null; longitude: number | null; label: string | null };
  /** The customer's vehicle, so the sheet can say what is being worked on. */
  vehicle: { label: string | null; type: string | null } | null;
  /** What the crew is coming to do, and the reference the customer quotes. */
  job: { number: string | null; service: string | null };
  tech: TrackingTech | null;
  fix: TrackingFix | null;
  /** Miles the technician still has to drive; 0 once they are on site. */
  distanceMiles: number | null;
  /**
   * Driving minutes, whole; 0 once arrived (there is nothing left to drive), and
   * null only when there is no position to measure from.
   */
  etaMinutes: number | null;
  /**
   * When the technician is expected to reach the address. The client counts down
   * to this between polls, so the number moves every second instead of jumping.
   */
  arrivalAt: string | null;
  /** The driving route used for the ETA, when a routing service answered. */
  route: {
    /** [lon, lat] pairs, ready for a GeoJSON LineString. */
    geometry: [number, number][] | null;
    durationSeconds: number | null;
    distanceMiles: number | null;
    source: "mapbox" | "osrm" | "straight";
    /**
     * True when this is the route dispatch froze at "on my way", which the crew
     * was told to drive, rather than a line recalculated from the moving car.
     */
    planned?: boolean;
    /** Drive time without congestion, when the provider reports it. */
    durationTypicalSeconds?: number | null;
    /** Seconds the traffic at the planned departure adds to that drive. */
    trafficDelaySeconds?: number | null;
    /**
     * Last traffic re-price of the frozen plan, so the client can count down
     * the same remaining time the server computed at the last poll.
     */
    repriced?: { atMiles: number; durationSeconds: number } | null;
  } | null;
  /** Where the technician sits along that route, for the driven/remaining split. */
  progress: {
    index: number;
    milesDriven: number;
    milesRemaining: number;
    fraction: number;
  } | null;
  arrived: boolean;
  /** Whether the live map may run, and why not when it cannot. */
  tracking: TrackingStatus;
  contact: { call: string | null; sms: string | null };
  events: TrackingEvent[];
  updatedAt: string;
};

/** One-line description of a job phase, used in the customer timeline. */
export function phaseLabel(phase: string | null | undefined, status: string | null | undefined) {
  const key = phase || status || "";
  switch (key) {
    case "waiting":
      return "Waiting for a technician";
    case "assigned":
    case "accepted":
      return "Technician assigned";
    case "confirmed":
      return "Scheduled";
    case "en_route":
      return "Technician on the way";
    case "arrived":
      return "Technician has arrived";
    case "in_progress":
      return "Installation in progress";
    case "completed":
      return "Installation complete";
    case "cancelled":
      return "Cancelled";
    default:
      return "Scheduled";
  }
}
