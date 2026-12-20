import { NextResponse } from 'next/server';
import { requireStaff } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';
import {
  sendAppointmentConfirmation,
  sendAppointmentReschedule,
} from '@/lib/appointment-notifications';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ bookingId: string }> }
) {
  const staff = await requireStaff(request, { permission: "appointments.notify" });
  if ('response' in staff) return staff.response;

  const { bookingId } = await params;
  const body = await request.json().catch(() => ({}));
  const kind = body?.kind === 'reschedule' ? 'reschedule' : 'confirmation';

  const { data: booking, error } = await supabaseAdmin
    .from('bookings')
    .select(
      'id, user_id, status, customer_email, customer_preferred_name, customer_legal_name, booking_date, scheduled_time, tech_contact_phone, total_amount, paid_amount, service_address, install_type, metadata'
    )
    .eq('id', bookingId)
    .single();

  if (error || !booking) {
    return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
  }

  if (booking.status !== 'confirmed') {
    return NextResponse.json(
      { error: 'Only confirmed appointments can be notified.' },
      { status: 400 }
    );
  }

  try {
    const result =
      kind === 'reschedule'
        ? await sendAppointmentReschedule(booking)
        : await sendAppointmentConfirmation(booking);

    return NextResponse.json({ success: true, kind, ...result });
  } catch (notificationError) {
    const message =
      notificationError instanceof Error
        ? notificationError.message
        : 'Notification failed';
    console.error('Admin appointment notification failed:', notificationError);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
