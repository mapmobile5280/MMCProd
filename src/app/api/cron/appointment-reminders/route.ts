import { NextRequest, NextResponse } from 'next/server';
import { runAppointmentReminders } from '@/lib/appointment-reminders';

export const dynamic = 'force-dynamic';

/**
 * Daily reminder job. Call this once a day, for example at 9am Denver time:
 *
 *   GET /api/cron/appointment-reminders
 *   Authorization: Bearer $REMINDER_CRON_SECRET
 *
 * Vercel Cron uses CRON_SECRET automatically. The technician hub also triggers
 * the authenticated admin sweep periodically, so the schedule keeps working on
 * hosts that do not provide cron.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.REMINDER_CRON_SECRET || process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: 'REMINDER_CRON_SECRET is not configured' },
      { status: 503 }
    );
  }

  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await runAppointmentReminders();
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Reminder run failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
