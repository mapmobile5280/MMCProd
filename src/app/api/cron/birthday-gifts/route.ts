import { NextRequest, NextResponse } from "next/server";
import { runBirthdayGifts } from "@/lib/birthday-gifts";

export const dynamic = "force-dynamic";

/**
 * Monthly birthday gift run. Vercel Cron calls this with CRON_SECRET; a manual
 * run uses the same header:
 *
 *   GET /api/cron/birthday-gifts
 *   Authorization: Bearer $BIRTHDAY_CRON_SECRET
 *
 * The job is idempotent: a profile can only hold one birthday code per
 * birthday year, so running it daily would be safe too.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.BIRTHDAY_CRON_SECRET || process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "BIRTHDAY_CRON_SECRET is not configured" }, { status: 503 });
  }

  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await runBirthdayGifts();
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Birthday run failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
