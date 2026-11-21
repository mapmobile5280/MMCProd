import { supabaseAdmin } from '@/lib/supabase-admin';
import {
  appointmentDayKey,
  sendAppointmentReminder,
} from '@/lib/appointment-notifications';

export interface ReminderRunResult {
  date: string;
  due: number;
  emailed: number;
  texted: number;
  skipped: number;
  failures: string[];
}

/**
 * Send reminders for confirmed appointments scheduled tomorrow.
 *
 * This is safe to call repeatedly: successful sends are marked on the booking
 * and later runs skip them. It is shared by the cron route, the admin trigger
 * and the technician hub's periodic sweep.
 */
export async function runAppointmentReminders(
  now = new Date()
): Promise<ReminderRunResult> {
  const tomorrow = appointmentDayKey(
    new Date(now.getTime() + 24 * 60 * 60 * 1000)
  );
  const rangeStart = new Date(now.getTime() - 12 * 60 * 60 * 1000);
  const rangeEnd = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

  const { data, error } = await supabaseAdmin
    .from('bookings')
    .select(
      'id, user_id, customer_email, customer_preferred_name, customer_legal_name, booking_date, scheduled_time, tech_contact_phone, total_amount, paid_amount, service_address, install_type, metadata'
    )
    .eq('status', 'confirmed')
    .not('booking_date', 'is', null)
    .not('scheduled_time', 'is', null)
    .neq('scheduled_time', 'No Installation')
    .gte('booking_date', rangeStart.toISOString())
    .lte('booking_date', rangeEnd.toISOString());

  if (error) {
    console.error('Failed to load appointment reminders:', error);
    throw new Error('Failed to load appointments');
  }

  const due = (data || []).filter(
    (booking: any) =>
      appointmentDayKey(booking.booking_date) === tomorrow &&
      !booking.metadata?.appointment_reminder_sent_at
  );

  let emailed = 0;
  let texted = 0;
  let skipped = 0;
  const failures: string[] = [];

  for (const booking of due) {
    const result = await sendAppointmentReminder(booking);
    if (result.email) emailed += 1;
    if (result.sms) texted += 1;
    if (result.skipped || result.alreadySent || result.suppressed) skipped += 1;
    if (result.errors.length > 0) {
      failures.push(...result.errors.map((message) => `${booking.id}: ${message}`));
    }
  }

  return { date: tomorrow, due: due.length, emailed, texted, skipped, failures };
}
