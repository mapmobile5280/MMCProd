
/**
 * When a technician may start driving to a job.
 *
 * Accepting a job and heading to it are two different things: a technician can
 * claim work two weeks out, but they should not be "en route" for a fortnight.
 * The route opens on the job's own date, two hours before the appointment, and
 * never before midnight of that day (so an early-morning job does not open the
 * night before).
 */

export const EN_ROUTE_LEAD_MINUTES = 120;

/**
 * Local start time. Accepts "09:00 AM" and "09:00"; a job with no usable time is
 * treated as an all-day job, so its route opens at midnight rather than never.
 */
function startOfDay(
  year: number,
  month: number,
  day: number,
  scheduledTime: string | null | undefined
): Date {
  const value = String(scheduledTime ?? "").trim();

  const meridiem = value.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (meridiem) {
    let hours = parseInt(meridiem[1], 10);
    const minutes = parseInt(meridiem[2], 10);
    if (meridiem[3].toUpperCase() === "PM" && hours < 12) hours += 12;
    if (meridiem[3].toUpperCase() === "AM" && hours === 12) hours = 0;
    return new Date(year, month - 1, day, hours, minutes, 0, 0);
  }

  const twentyFour = value.match(/^(\d{1,2}):(\d{2})$/);
  if (twentyFour) {
    return new Date(
      year,
      month - 1,
      day,
      parseInt(twentyFour[1], 10),
      parseInt(twentyFour[2], 10),
      0,
      0
    );
  }

  return new Date(year, month - 1, day, 0, 0, 0, 0);
}
export const DEFAULT_JOB_MINUTES = 120;

export interface RouteWindow {
  /** Appointment start, in local time. */
  start: Date;
  /** Latest expected finish. */
  end: Date;
  /** Earliest moment "on my way" may be used. */
  opensAt: Date;
}

export function routeWindow(
  bookingDate: string,
  scheduledTime: string | null | undefined,
  durationMinutes: number = DEFAULT_JOB_MINUTES
): RouteWindow | null {
  const dateOnly = String(bookingDate ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOnly)) return null;

  const [year, month, day] = dateOnly.split("-").map((part) => parseInt(part, 10));
  if (![year, month, day].every((n) => Number.isFinite(n))) return null;

  const start = startOfDay(year, month, day, scheduledTime);

  const end = new Date(start.getTime() + Math.max(15, durationMinutes) * 60_000);

  const lead = new Date(start.getTime() - EN_ROUTE_LEAD_MINUTES * 60_000);
  const midnight = new Date(start);
  midnight.setHours(0, 0, 0, 0);
  const opensAt = lead > midnight ? lead : midnight;

  return { start, end, opensAt };
}

export interface RouteDecision {
  allowed: boolean;
  window: RouteWindow | null;
  reason?: string;
}

/** Server-side check; the hub also uses it to enable or grey out the button. */
export function canGoEnRoute(
  now: Date,
  bookingDate: string,
  scheduledTime: string | null | undefined,
  durationMinutes: number = DEFAULT_JOB_MINUTES
): RouteDecision {
  const window = routeWindow(bookingDate, scheduledTime, durationMinutes);
  if (!window) {
    return { allowed: false, window: null, reason: "This job has no usable date." };
  }

  if (now.getTime() < window.opensAt.getTime()) {
    const when = window.opensAt.toLocaleString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    return {
      allowed: false,
      window,
      reason: `This job is on ${window.start.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      })}. Heading out opens ${when}.`,
    };
  }

  return { allowed: true, window };
}
