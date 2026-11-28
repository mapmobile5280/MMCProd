/**
 * Time handling for the whole app.
 *
 * Two values here both look like dates, and treating them alike is how rows end
 * up showing the wrong day:
 *
 *  - An **instant** (`created_at`, `paid_at`, an audit row) is the same moment
 *    for everyone. It is shown in the viewer's own zone, with the zone printed,
 *    so a customer in Toronto reads the time they actually paid instead of the
 *    shop's clock.
 *  - A **calendar day** (`booking_date`, a "moved from" date) has no time of day.
 *    Converting it to a zone is what turns Nov 27 into Nov 26 west of UTC, so it
 *    is formatted straight from the stored day and never converted.
 *
 * Records keep the shop's clock: exports, notification bodies and anything that
 * has to read the same for every operator use `RECORD_TIME_ZONE`, while the
 * database keeps storing UTC as it always has.
 */

export const RECORD_TIME_ZONE = "America/Denver";

type DateInput = string | number | Date | null | undefined;

const asDate = (value: DateInput): Date | null => {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const DAY = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * The calendar day as `YYYY-MM-DD`, read from the string rather than converted,
 * so a stored `2026-11-27T00:00:00+00:00` stays the 27th everywhere.
 */
export function isoDay(value: DateInput): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${value.getFullYear()}-${month}-${day}`;
  }
  const match = String(value).match(DAY);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/** A calendar day, e.g. "Nov 27, 2026" — identical in every timezone. */
export function formatCalendarDay(
  value: DateInput,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }
): string {
  const day = isoDay(value);
  if (!day) return "—";
  // Local noon: far enough from midnight that no offset can move the day.
  const date = new Date(`${day}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", options);
}

/** An instant in the viewer's own zone with its zone named, e.g. "Nov 28, 2026, 12:34 AM MST". */
export function formatActivity(
  value: DateInput,
  options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  },
  locale?: string
): string {
  const date = asDate(value);
  if (!date) return "—";
  return date.toLocaleString(locale, options);
}

/** The viewer-local date of an instant. */
export function formatActivityDay(
  value: DateInput,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" },
  locale?: string
): string {
  const date = asDate(value);
  if (!date) return "—";
  return date.toLocaleDateString(locale, options);
}

/** The viewer-local clock time of an instant, with the zone name. */
export function formatActivityTime(
  value: DateInput,
  options: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", timeZoneName: "short" },
  locale?: string
): string {
  const date = asDate(value);
  if (!date) return "—";
  return date.toLocaleTimeString(locale, options);
}

/**
 * An instant on the shop's clock. Use this for anything that is a record rather
 * than something a person is reading: exports, notification bodies, printed
 * receipts — so two people in different zones describe the same job identically.
 */
export function formatRecord(
  value: DateInput,
  options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }
): string {
  const date = asDate(value);
  if (!date) return "—";
  return date.toLocaleString("en-US", { ...options, timeZone: RECORD_TIME_ZONE });
}

/** The viewer's IANA zone, for labels such as "times shown in your local time". */
export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "your local time";
  } catch {
    return "your local time";
  }
}
