import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";
import {
  AUTO_ASSIGN_HORIZON_MS,
  HOUR_MS,
  bookingWindow,
  decideDispatchAction,
  rankEligibleTechs,
  type ScheduledBooking,
  type TechCandidate,
} from "@/lib/auto-dispatch";

export const dynamic = "force-dynamic";

/**
 * Date-based auto-dispatch sweep.
 *
 *   GET /api/cron/auto-dispatch
 *   Authorization: Bearer $AUTO_DISPATCH_CRON_SECRET (or $CRON_SECRET)
 *
 * Run every 5–10 minutes. It only ever *assigns unassigned work*: a job a
 * technician already accepted is never touched, and the update is guarded on
 * `assigned_tech_id is null` so two concurrent sweeps cannot double-assign.
 *
 * The rules live in `src/lib/auto-dispatch.ts` and are unit tested.
 */
export async function GET(request: NextRequest) {
  const secret =
    process.env.AUTO_DISPATCH_CRON_SECRET || process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "AUTO_DISPATCH_CRON_SECRET is not configured" },
      { status: 503 }
    );
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // `?dryRun=1` reports what the sweep would do without writing anything, so the
  // rules can be exercised against live data safely.
  const dryRun = request.nextUrl.searchParams.get("dryRun") === "1";

  const now = new Date();
  const horizon = new Date(now.getTime() + AUTO_ASSIGN_HORIZON_MS + 24 * HOUR_MS);

  try {
    const { data: bookings, error } = await supabaseAdmin
      .from("bookings")
      .select(
        "id, booking_date, scheduled_time, latitude, longitude, assigned_tech_id, status, payment_status, metadata"
      )
      .is("assigned_tech_id", null)
      .in("status", ["confirmed", "pending"])
      .in("payment_status", ["paid", "partial"])
      .lte("booking_date", horizon.toISOString())
      .order("booking_date", { ascending: true });

    if (error) throw error;

    const summary = {
      dryRun,
      scanned: bookings?.length ?? 0,
      offered: 0,
      assigned: 0,
      skipped: 0,
      noCandidate: 0,
      details: [] as Array<Record<string, unknown>>,
    };

    if (!bookings || bookings.length === 0) {
      return NextResponse.json({ success: true, ...summary });
    }

    // Roster and calendars are loaded once per sweep.
    const { data: profiles } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, role, staff_removed_at")
      .in("role", ["technician", "admin"])
      .is("staff_removed_at", null);

    const { data: positions } = await supabaseAdmin
      .from("tech_locations")
      .select("tech_id, latitude, longitude, updated_at")
      .order("updated_at", { ascending: false })
      .limit(500);

    const latestPosition = new Map<string, { latitude: number; longitude: number }>();
    for (const row of positions ?? []) {
      if (!latestPosition.has(row.tech_id)) {
        latestPosition.set(row.tech_id, {
          latitude: row.latitude,
          longitude: row.longitude,
        });
      }
    }

    const { data: assigned } = await supabaseAdmin
      .from("bookings")
      .select("id, assigned_tech_id, booking_date, scheduled_time, status")
      .not("assigned_tech_id", "is", null)
      .in("status", ["confirmed", "in_progress"])
      .gte("booking_date", new Date(now.getTime() - 12 * HOUR_MS).toISOString())
      .lte("booking_date", horizon.toISOString());

    const calendars = new Map<string, ScheduledBooking[]>();
    for (const row of assigned ?? []) {
      const list = calendars.get(row.assigned_tech_id) ?? [];
      list.push({
        id: row.id,
        booking_date: row.booking_date,
        scheduled_time: row.scheduled_time,
      } as ScheduledBooking & { id: string });
      calendars.set(row.assigned_tech_id, list);
    }

    for (const booking of bookings) {
      const offeredRaw = (booking.metadata as Record<string, unknown> | null)
        ?.dispatch_offered_at as string | undefined;
      const offeredAt = offeredRaw ? new Date(offeredRaw) : null;

      const decision = decideDispatchAction({
        booking: {
          booking_date: booking.booking_date,
          scheduled_time: booking.scheduled_time,
          assignedTechId: booking.assigned_tech_id,
        },
        now,
        offeredAt,
      });

      if (decision.action === "skip") {
        summary.skipped += 1;
        continue;
      }

      if (decision.action === "offer") {
        // Same-day first refusal: stamp the start of the 30-minute window.
        if (dryRun) {
          summary.offered += 1;
          summary.details.push({ bookingId: booking.id, action: "would_offer" });
          continue;
        }
        await supabaseAdmin
          .from("bookings")
          .update({
            metadata: {
              ...(booking.metadata ?? {}),
              dispatch_offered_at: now.toISOString(),
            },
            updated_at: now.toISOString(),
          })
          .eq("id", booking.id);

        summary.offered += 1;
        summary.details.push({ bookingId: booking.id, action: "offered" });
        continue;
      }

      const candidates: TechCandidate[] = (profiles ?? []).map((profile) => {
        const position = latestPosition.get(profile.id);
        return {
          id: profile.id,
          name: profile.full_name,
          latitude: position?.latitude ?? null,
          longitude: position?.longitude ?? null,
          bookings: calendars.get(profile.id) ?? [],
        };
      });

      const { eligible, rejected } = rankEligibleTechs({
        booking: {
          id: booking.id,
          booking_date: booking.booking_date,
          scheduled_time: booking.scheduled_time,
          latitude: booking.latitude,
          longitude: booking.longitude,
          durationMinutes:
            (booking.metadata as Record<string, unknown> | null)?.job_minutes as
              | number
              | undefined,
        },
        candidates,
      });

      const winner = eligible[0];
      if (!winner) {
        summary.noCandidate += 1;
        summary.details.push({
          bookingId: booking.id,
          action: "no_candidate",
          rejected,
        });
        continue;
      }

      if (dryRun) {
        summary.assigned += 1;
        summary.details.push({
          bookingId: booking.id,
          action: "would_assign",
          techId: winner.techId,
          distanceMiles: winner.distanceMiles,
          reason: decision.reason,
        });
        continue;
      }

      const { data: updated, error: updateError } = await supabaseAdmin
        .from("bookings")
        .update({
          assigned_tech_id: winner.techId,
          status: "confirmed",
          metadata: {
            ...(booking.metadata ?? {}),
            // Assigned, not driving: the technician heads out on the day.
            job_phase: "accepted",
            accepted_at: now.toISOString(),
            assigned_at: now.toISOString(),
            assignment_source: "auto_dispatch",
            assignment_reason: decision.reason,
            assignment_distance_miles:
              winner.distanceMiles == null
                ? null
                : Number(winner.distanceMiles.toFixed(2)),
          },
          updated_at: now.toISOString(),
        })
        .eq("id", booking.id)
        .is("assigned_tech_id", null)
        .select("id, assigned_tech_id")
        .maybeSingle();

      if (updateError) throw updateError;
      if (!updated) {
        // Someone accepted it between the read and the write.
        summary.skipped += 1;
        continue;
      }

      summary.assigned += 1;
      summary.details.push({
        bookingId: booking.id,
        action: "assigned",
        techId: winner.techId,
        distanceMiles: winner.distanceMiles,
        reason: decision.reason,
      });

      await logAudit({
        client: supabaseAdmin,
        action: "UPDATE_BOOKING",
        entityType: "booking",
        entityId: booking.id,
        metadata: {
          type: "auto_dispatch_assignment",
          tech_id: winner.techId,
          reason: decision.reason,
          window: bookingWindow({
            booking_date: booking.booking_date,
            scheduled_time: booking.scheduled_time,
          }),
        },
      });
    }

    return NextResponse.json({ success: true, ...summary });
  } catch (error) {
    console.error("Auto-dispatch sweep failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Auto-dispatch failed" },
      { status: 500 }
    );
  }
}
