import { supabaseAdmin } from "@/lib/supabase-admin";
import { hasTrafficProvider, planRoute } from "@/lib/tech-routing";
import { projectOnRoute, readRoutePlan, routeMiles, type RoutePlan } from "@/lib/route-plan";

/**
 * Re-prices a frozen route with the traffic of right now.
 *
 * The plan handed over at "on my way" is priced for the departure it was asked
 * about. Traffic is not constant, so a drive that is still under way would keep
 * showing yesterday's estimate; every few minutes the route is asked again from
 * the technician's current position, for the current time of day, and the job's
 * stored plan is replaced. A failure keeps the previous plan, which is only a
 * staler estimate — never a broken map.
 *
 * Deliberately not reachable from a public tracking link: only the technician's
 * authenticated position ping calls this, so holding a link can neither spend
 * routing quota nor write to the database. The guards below are the second line
 * of defence for that endpoint.
 */
export const ROUTE_REFRESH_MS = 5 * 60 * 1000;

/** Refreshes in progress, so two pings cannot both buy a route. */
const inFlight = new Set<string>();
/** Last attempt per job: a provider that fails is not retried on every ping. */
const lastAttempt = new Map<string, number>();

type Fix = { latitude: number; longitude: number } | null | undefined;
type Destination = { latitude: number | null; longitude: number | null };

export async function refreshRoutePlan({
  bookingId,
  phase,
  metadata,
  fix,
  destination,
  now = Date.now(),
}: {
  bookingId: string;
  phase?: string | null;
  metadata: Record<string, unknown>;
  fix: Fix;
  destination: Destination;
  now?: number;
}): Promise<RoutePlan | null> {
  const plan = readRoutePlan(metadata.route_plan);
  if (!plan) return null;

  // Nothing to re-price: the drive is over, or it has not started.
  if (phase !== "en_route") return plan;
  // Without a traffic model there is nothing newer to say, so a ping must not
  // turn into a routing call and a write.
  if (!hasTrafficProvider()) return plan;
  if (!fix || destination.latitude === null || destination.longitude === null) return plan;

  const plannedAt = new Date(plan.plannedAt || 0).getTime();
  if (Number.isFinite(plannedAt) && now - plannedAt < ROUTE_REFRESH_MS) return plan;

  const attemptedAt = lastAttempt.get(bookingId) ?? 0;
  if (now - attemptedAt < ROUTE_REFRESH_MS) return plan;
  if (inFlight.has(bookingId)) return plan;

  inFlight.add(bookingId);
  lastAttempt.set(bookingId, now);
  try {
    const replanned = await planRoute(
      fix.latitude,
      fix.longitude,
      destination.latitude,
      destination.longitude,
      new Date(now)
    );
    if (!replanned) return plan;

    // Only the price changes. The geometry stays exactly the line dispatch gave,
    // because swapping it mid-drive makes every later fix look off-route and
    // freezes the progress the customer is watching.
    const total = routeMiles(plan.geometry) || plan.distanceMiles;
    const atMiles = Math.min(total, Math.max(0, projectOnRoute(plan.geometry, fix)?.miles ?? 0));
    const updated: RoutePlan = {
      ...plan,
      plannedAt: new Date(now).toISOString(),
      departAt: replanned.departAt ?? plan.departAt ?? null,
      repriced: {
        at: new Date(now).toISOString(),
        atMiles,
        durationSeconds: replanned.durationSeconds,
        durationTypicalSeconds: replanned.durationTypicalSeconds ?? null,
        trafficDelaySeconds: replanned.trafficDelaySeconds ?? null,
      },
    };

    // Re-read the row before writing: the job's phase and other metadata may
    // have moved on since the caller last looked, and a spread of a stale copy
    // would undo that.
    const { data: fresh } = await supabaseAdmin
      .from("bookings")
      .select("metadata")
      .eq("id", bookingId)
      .maybeSingle();

    await supabaseAdmin
      .from("bookings")
      .update({
        metadata: {
          ...(fresh?.metadata ?? metadata),
          route_plan: updated,
          route_planned_at: updated.plannedAt,
        },
      })
      .eq("id", bookingId);

    return updated;
  } finally {
    inFlight.delete(bookingId);
  }
}
