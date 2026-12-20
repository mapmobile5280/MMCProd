import { NextResponse } from 'next/server';
import { requireStaff } from '@/lib/api-auth';
import { runAppointmentReminders } from '@/lib/appointment-reminders';

export async function POST(request: Request) {
  const staff = await requireStaff(request, { permission: "appointments.notify" });
  if ('response' in staff) return staff.response;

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
