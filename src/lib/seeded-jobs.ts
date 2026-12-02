/**
 * Demo history written by scripts/seed-map-jobs.mjs: it fills the service map
 * with coverage, but it is not work anyone paid for. Every row the seeder
 * creates carries metadata.seeded / metadata.seed_key.
 *
 * The map deliberately shows these rows; everything that reports money, counts
 * or a customer's history goes through the helpers below instead.
 */

type WithMetadata = { metadata?: unknown };

export function isSeededBooking(booking: WithMetadata | null | undefined): boolean {
  const meta = booking?.metadata;
  if (!meta || typeof meta !== "object") return false;
  const record = meta as Record<string, unknown>;
  return record.seeded === true || Boolean(record.seed_key);
}

/**
 * A walkthrough row: seeded map coverage (metadata.seeded / seed_key) or a demo
 * customer's booking (metadata.demo / demo_key).
 *
 * These rows make screens look populated, and any technician position attached
 * to one was placed by hand rather than reported by a phone. Nothing that shows
 * a live drive may serve them, or a customer watches a car that does not exist.
 */
export function isDemoBooking(booking: WithMetadata | null | undefined): boolean {
  const meta = booking?.metadata;
  if (!meta || typeof meta !== "object") return false;
  const record = meta as Record<string, unknown>;
  return record.demo === true || Boolean(record.demo_key) || isSeededBooking(booking);
}

/** Rows a real customer actually booked, in their original order. */
export function realBookings<T extends WithMetadata>(rows: T[] | null | undefined): T[] {
  return (rows ?? []).filter((row) => !isSeededBooking(row));
}

/**
 * Ids of the seeded rows, so joined tables (payments, ledgers) can be filtered
 * without loading every booking again.
 */
export function seededBookingIds(
  rows: Array<WithMetadata & { id?: string | null }> | null | undefined
): Set<string> {
  const ids = new Set<string>();
  for (const row of rows ?? []) {
    if (row.id && isSeededBooking(row)) ids.add(row.id);
  }
  return ids;
}

/** The newest real bookings by created_at, capped at limit. */
export function newestRealBookings<T extends WithMetadata & { created_at?: string | null }>(
  rows: T[] | null | undefined,
  limit: number
): T[] {
  return realBookings(rows)
    .slice()
    .sort(
      (a, b) =>
        new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime()
    )
    .slice(0, limit);
}
