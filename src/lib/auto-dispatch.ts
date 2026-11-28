/**
 * Date-based auto-dispatch for technician deployments.
 *
 * The board is a free-for-all today: a paid job sits there until somebody taps
 * Accept, and nobody is told when it has been sitting too long. These rules make
 * the day-before and same-day cases deterministic:
 *
 *   - A job whose start is more than 24h away is left for the normal board.
 *   - Inside 24h, an unclaimed job is assigned automatically to a technician who
 *     is free for the whole window (no overlap).
 *   - On the day itself, technicians keep first refusal for 30 minutes; after
 *     that the job is pushed to the nearest eligible technician.
 *   - "Eligible" means free at that time, and — when they already have work
 *     that day — finishing no more than an hour before the new job starts.
 *
 * Everything here is pure so the rules can be tested without a database; the
 * cron route feeds it rows.
 */

export const HOUR_MS = 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

/** How long a same-day job stays on offer to technicians before it is pushed. */
export const SAME_DAY_CHOICE_MS = 30 * MINUTE_MS;

/** Jobs further out than this stay on the open board. */
export const AUTO_ASSIGN_HORIZON_MS = 24 * HOUR_MS;

/** Largest gap allowed between a technician's previous finish and a new start. */
export const MAX_GAP_AFTER_PREVIOUS_MS = HOUR_MS;

/** Assumed on-site time when a booking carries no duration. */
export const DEFAULT_JOB_DURATION_MS = 2 * HOUR_MS;

export interface BookingWindow {
  start: Date;
  end: Date;
}

export interface ScheduledBooking {
  booking_date: string;
  scheduled_time?: string | null;
  /** Optional explicit duration in minutes (metadata.job_minutes). */
  durationMinutes?: number | null;
}

/**
 * Combines `booking_date` with the human `scheduled_time` ("09:00 AM").
 *
 * booking_date is a timestamptz, so its date part is read as a plain YYYY-MM-DD
 * and rebuilt in local time — the same approach `accept-job` uses, which keeps
 * "9 AM" meaning 9 AM on site rather than 9 AM UTC.
 */
export function scheduledStart(
  bookingDate: string,
  scheduledTime?: string | null
): Date {
  const base = new Date(bookingDate);
  if (!scheduledTime) return base;

  const match = scheduledTime.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!match) return base;

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiem = match[3].toUpperCase();
  if (meridiem === "PM" && hours < 12) hours += 12;
  if (meridiem === "AM" && hours === 12) hours = 0;

  const dateOnly = bookingDate.split("T")[0];
  const parts = dateOnly.split("-").map((part) => parseInt(part, 10));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return new Date(parts[0], parts[1] - 1, parts[2], hours, minutes, 0, 0);
  }

  const rebuilt = new Date(base);
  rebuilt.setHours(hours, minutes, 0, 0);
  return rebuilt;
}

/** The interval a job occupies on a technician's calendar. */
export function bookingWindow(booking: ScheduledBooking): BookingWindow {
  const start = scheduledStart(booking.booking_date, booking.scheduled_time);
  const duration = Math.max(
    15 * MINUTE_MS,
    (booking.durationMinutes ?? DEFAULT_JOB_DURATION_MS / MINUTE_MS) * MINUTE_MS
  );
  return { start, end: new Date(start.getTime() + duration) };
}

/** Half-open overlap: 10:00-12:00 and 12:00-14:00 do not collide. */
export function windowsOverlap(a: BookingWindow, b: BookingWindow): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Great-circle distance in miles. */
export function distanceMiles(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function sameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export type DispatchAction = "skip" | "offer" | "auto_assign";

export interface DispatchDecision {
  action: DispatchAction;
  reason: string;
}

/**
 * Whether a booking should be offered or pushed right now.
 *
 * `offeredAt` is the timestamp the job was first put on offer (stored in
 * `metadata.dispatch_offered_at`); null means it has not been offered yet.
 */
export function decideDispatchAction(input: {
  booking: ScheduledBooking & { assignedTechId?: string | null };
  now: Date;
  offeredAt?: Date | null;
}): DispatchDecision {
  const { booking, now, offeredAt } = input;

  if (booking.assignedTechId) {
    return { action: "skip", reason: "already_assigned" };
  }

  const window = bookingWindow(booking);
  const untilStart = window.start.getTime() - now.getTime();

  if (untilStart <= 0) {
    return { action: "skip", reason: "window_started" };
  }
  if (untilStart > AUTO_ASSIGN_HORIZON_MS) {
    return { action: "skip", reason: "beyond_24h" };
  }

  if (!sameLocalDay(window.start, now)) {
    // Tomorrow's work (inside 24h): assign with no waiting period, because the
    // technician still has a day's notice.
    return { action: "auto_assign", reason: "next_day_inside_24h" };
  }

  // Same day: technicians get first refusal for 30 minutes.
  if (!offeredAt) {
    return { action: "offer", reason: "same_day_offer_started" };
  }
  if (now.getTime() - offeredAt.getTime() < SAME_DAY_CHOICE_MS) {
    return { action: "skip", reason: "offer_window_open" };
  }
  return { action: "auto_assign", reason: "same_day_offer_expired" };
}

export interface TechCandidate {
  id: string;
  name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  /** The candidate's other jobs, already scoped to the day in question. */
  bookings: Array<ScheduledBooking & { id?: string }>;
}

export interface Rejection {
  techId: string;
  reason: string;
}

export interface Assignment {
  techId: string;
  distanceMiles: number | null;
  reason: string;
}

/**
 * Picks the nearest technician who can actually take the job.
 *
 * Rejections are returned alongside the winner so the route can log why someone
 * was skipped rather than silently ignoring half the roster.
 */
export function rankEligibleTechs(input: {
  booking: ScheduledBooking & { id?: string; latitude?: number | null; longitude?: number | null };
  candidates: TechCandidate[];
}): { eligible: Assignment[]; rejected: Rejection[] } {
  const target = bookingWindow(input.booking);
  const eligible: Assignment[] = [];
  const rejected: Rejection[] = [];

  for (const tech of input.candidates) {
    const others = tech.bookings
      .filter((other) => other.id !== input.booking.id)
      .map((other) => bookingWindow(other));

    const clash = others.find((window) => windowsOverlap(window, target));
    if (clash) {
      rejected.push({ techId: tech.id, reason: "overlapping_job" });
      continue;
    }

    // If they already work that day, they must finish within the hour before
    // this job starts — otherwise they cannot realistically get there.
    const earlier = others
      .filter((window) => window.end <= target.start)
      .sort((a, b) => b.end.getTime() - a.end.getTime())[0];

    if (earlier) {
      const gap = target.start.getTime() - earlier.end.getTime();
      if (gap > MAX_GAP_AFTER_PREVIOUS_MS) {
        rejected.push({ techId: tech.id, reason: "gap_over_one_hour" });
        continue;
      }
    }

    const distance =
      tech.latitude != null &&
      tech.longitude != null &&
      input.booking.latitude != null &&
      input.booking.longitude != null
        ? distanceMiles(
            tech.latitude,
            tech.longitude,
            input.booking.latitude,
            input.booking.longitude
          )
        : null;

    eligible.push({
      techId: tech.id,
      distanceMiles: distance,
      reason: earlier ? "after_previous_job" : "free_window",
    });
  }

  // Nearest first; candidates with a known position always beat unknown ones,
  // and ties break on id so the choice is stable across runs.
  eligible.sort((a, b) => {
    if (a.distanceMiles == null && b.distanceMiles == null) {
      return a.techId.localeCompare(b.techId);
    }
    if (a.distanceMiles == null) return 1;
    if (b.distanceMiles == null) return -1;
    if (a.distanceMiles !== b.distanceMiles) return a.distanceMiles - b.distanceMiles;
    return a.techId.localeCompare(b.techId);
  });

  return { eligible, rejected };
}
