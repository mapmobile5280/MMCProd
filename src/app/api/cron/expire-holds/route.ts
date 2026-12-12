import { NextRequest, NextResponse } from "next/server";
import { expireHeldTickets } from "@/lib/erp/actions";

export const dynamic = "force-dynamic";

/**
 * Daily sweep for ERP screen 1.2. A held ticket older than 7 days gives its
 * reserved parts back to stock and is marked EXPIRED.
 *
 * Vercel Cron calls this with CRON_SECRET; a manual run uses the same header:
 *
 *   GET /api/cron/expire-holds
 *   Authorization: Bearer $HOLD_CRON_SECRET
 *
 * The job is idempotent: the status change is conditional, so a ticket is only
 * released once. Screen 1.2 also runs the same sweep when it opens.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.HOLD_CRON_SECRET || process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "HOLD_CRON_SECRET is not configured" }, { status: 503 });
  }

  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await expireHeldTickets();
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Hold expiry failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
