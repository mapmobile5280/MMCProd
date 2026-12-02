import { supabaseAdmin } from "@/lib/supabase-admin";
import { planRoute } from "@/lib/tech-routing";
import { readRoutePlan, type RoutePlan } from "@/lib/route-plan";

/**
 * Re-prices a frozen route with the traffic of right now.
 *
 * The plan handed over at "on my way" is priced for the departure it was asked
 * about. Traffic is not constant, so a drive that is still under way would keep
 * showing yesterday's estimate; every few minutes the route is asked again from
 * the technician's current position, for the current time of day, and the job's
 * stored plan is replaced. A failure keeps the previous plan, which is only a
 * staler estimate — never a broken map.
 */
export const ROUTE_REFRESH_MS = 5 * 60 * 1000;

type Fix = { latitude: number; longitude: number } | null | undefined;
type Destination = { latitude: number | null; longitude: number | null };

export async function refreshRoutePlan({
  bookingId,
  metadata,
  fix,
  destination,
  now = Date.now(),
}: {
  bookingId: string;
  metadata: Record<string, unknown>;
  fix: Fix;
  destination: Destination;
  now?: number;
}): Promise<RoutePlan | null> {
  const plan = readRoutePlan(metadata.route_plan);
  if (!plan) return null;
  if (!fix || destination.latitude === null || destination.longitude === null) return plan;

  const plannedAt = new Date(plan.plannedAt || 0).getTime();
  if (Number.isFinite(plannedAt) && now - plannedAt < ROUTE_REFRESH_MS) return plan;

  const replanned = await planRoute(
    fix.latitude,
    fix.longitude,
    destination.latitude,
    destination.longitude,
    new Date(now)
  );
  if (!replanned) return plan;

  await supabaseAdmin
    .from("bookings")
    .update({
      metadata: {
        ...metadata,
        route_plan: replanned,
        route_planned_at: replanned.plannedAt,
      },
    })
    .eq("id", bookingId);

  return replanned;
}
