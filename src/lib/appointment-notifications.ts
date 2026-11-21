import { sendEmail, isEmailConfigured } from '@/lib/email';
import {
  isSmsConfigured,
  sendAppointmentReminderSms,
  sendAppointmentUpdateSms,
  sendBookingConfirmationSms,
  toE164,
} from '@/lib/sms';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { BUSINESS_ADDRESS_LINE, BUSINESS_PHONE_DISPLAY } from '@/lib/business-contact';
import { siteOrigin } from '@/lib/site-url';
import { createBookingToken } from '@/lib/booking-access';

export interface AppointmentNotificationBooking {
  id: string;
  user_id?: string | null;
  customer_email?: string | null;
  customer_preferred_name?: string | null;
  customer_legal_name?: string | null;
  booking_date?: string | null;
  scheduled_time?: string | null;
  tech_contact_phone?: string | null;
  total_amount?: number | string | null;
  paid_amount?: number | string | null;
  service_address?: string | null;
  install_type?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface AppointmentNotificationResult {
  email: boolean;
  sms: boolean;
  skipped: boolean;
  alreadySent: boolean;
  suppressed: string[];
  errors: string[];
}

const SITE_URL = siteOrigin();
const TIME_ZONE = 'America/Denver';

export function hasAppointment(booking: AppointmentNotificationBooking): boolean {
  return Boolean(
    booking.booking_date &&
      booking.scheduled_time &&
      booking.scheduled_time !== 'No Installation'
  );
}

function customerName(booking: AppointmentNotificationBooking): string {
  return (
    booking.customer_preferred_name ||
    booking.customer_legal_name ||
    'there'
  ).trim();
}

function firstName(booking: AppointmentNotificationBooking): string {
  return customerName(booking).split(/\s+/)[0] || 'there';
}

export function formatAppointmentDate(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';

  return date.toLocaleDateString('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatAppointmentWindow(value?: string | null): string {
  if (!value || value === 'No Installation') return '';

  const match = value.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!match) return value;

  let hour = Number(match[1]);
  const minute = match[2] || '00';
  const meridiem = match[3]?.toUpperCase();

  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;

  const start = new Date();
  start.setHours(hour, Number(minute), 0, 0);

  return start.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function whenLabel(booking: AppointmentNotificationBooking): string {
  const date = formatAppointmentDate(booking.booking_date);
  const time = formatAppointmentWindow(booking.scheduled_time);
  return [date, time].filter(Boolean).join(' at ');
}

function balanceDue(booking: AppointmentNotificationBooking): number {
  return Math.max(
    0,
    Math.round(
      (Number(booking.total_amount || 0) - Number(booking.paid_amount || 0)) * 100
    ) / 100
  );
}

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function detailRow(label: string, value: string): string {
  if (!value) return '';
  return `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #202020;color:#8b8b8b;font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:10px 0 10px 24px;border-bottom:1px solid #202020;color:#ffffff;font-size:15px;font-weight:700;text-align:right;vertical-align:top;">${escapeHtml(value)}</td>
    </tr>`;
}

function emailHtml({
  heading,
  preview,
  intro,
  booking,
  trackUrl,
}: {
  heading: string;
  preview: string;
  intro: string;
  booking: AppointmentNotificationBooking;
  trackUrl?: string;
}): string {
  const balance = balanceDue(booking);
  const location = booking.service_address || '';
  // Guests have no account to manage anything from, so the call to action is
  // the verified, one-time-link conversion instead.
  const isGuest = !booking.user_id;
  const action = isGuest
    ? {
        href: trackUrl || `${SITE_URL}/auth/claim`,
        label: trackUrl ? 'Track this order' : 'Save this booking',
        note: 'Follow the status, appointment and payments any time from this link. Creating an account is optional — the link keeps working either way.',
      }
    : {
        href: `${SITE_URL}/dashboard/profile`,
        label: 'Manage appointment',
        note: 'Need to change your appointment? Manage it from your account or contact our team.',
      };
  const rows = [
    detailRow('Booking number', booking.id.slice(0, 8).toUpperCase()),
    detailRow('Date', formatAppointmentDate(booking.booking_date)),
    detailRow('Time', formatAppointmentWindow(booking.scheduled_time)),
    detailRow('Location', location),
    detailRow('Service', booking.install_type || 'Mobile installation'),
    balance > 0 ? detailRow('Balance due', money(balance)) : '',
  ].join('');

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(heading)}</title>
  </head>
  <body style="margin:0;padding:0;background:#050505;color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
    <div style="max-width:600px;margin:0 auto;padding:32px 16px;">
      <div style="border:1px solid #1d1d1d;border-radius:24px;overflow:hidden;background:#0a0a0a;">
        <div style="padding:34px 32px;background:linear-gradient(135deg,#0066ff 0%,#003c99 100%);">
          <div style="font-size:26px;font-weight:900;letter-spacing:-1px;">MAP<span style="color:#b8d7ff;">mobile</span> CO</div>
          <div style="margin-top:8px;font-size:10px;font-weight:800;letter-spacing:3px;color:rgba(255,255,255,.7);text-transform:uppercase;">Premium Mobile Electronics</div>
        </div>
        <div style="padding:36px 32px;">
          <h1 style="margin:0 0 16px;font-size:26px;line-height:1.15;font-weight:900;text-transform:uppercase;letter-spacing:-.5px;">${escapeHtml(heading)}</h1>
          <p style="margin:0 0 28px;color:#b0b0b0;font-size:15px;line-height:1.6;">Hi ${escapeHtml(firstName(booking))}, ${escapeHtml(intro)}</p>
          <table role="presentation" style="width:100%;border-collapse:collapse;">${rows}</table>
          <p style="margin:28px 0 0;color:#b0b0b0;font-size:14px;line-height:1.6;">${escapeHtml(action.note)}</p>
          <a href="${action.href}" style="display:inline-block;margin-top:24px;padding:14px 24px;border-radius:12px;background:#0066ff;color:#ffffff;text-decoration:none;font-size:12px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;">${escapeHtml(action.label)}</a>
        </div>
        <div style="padding:24px 32px;border-top:1px solid #1d1d1d;color:#666666;font-size:10px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;">
          MAPmobile CO · ${BUSINESS_PHONE_DISPLAY} · ${BUSINESS_ADDRESS_LINE} · <a href="${SITE_URL}/dashboard/profile" style="color:#8b8b8b;">Notification preferences</a>
        </div>
      </div>
    </div>
  </body>
</html>`;
}

async function markNotification(
  booking: AppointmentNotificationBooking,
  key: string
): Promise<void> {
  // Re-read metadata so a notification marker cannot overwrite a concurrent
  // change such as the restocking-fee payment record.
  const { data: current } = await supabaseAdmin
    .from('bookings')
    .select('metadata')
    .eq('id', booking.id)
    .maybeSingle();

  const { error } = await supabaseAdmin
    .from('bookings')
    .update({
      metadata: {
        ...(booking.metadata || {}),
        ...(current?.metadata || {}),
        [key]: new Date().toISOString(),
      },
    })
    .eq('id', booking.id);

  if (error) {
    console.error(`Failed to record ${key} for booking ${booking.id}:`, error);
  }
}

async function deliver(
  booking: AppointmentNotificationBooking,
  kind: 'confirmation' | 'reminder' | 'reschedule',
  marker: string,
  force = false
): Promise<AppointmentNotificationResult> {
  const result: AppointmentNotificationResult = {
    email: false,
    sms: false,
    skipped: false,
    alreadySent: false,
    suppressed: [],
    errors: [],
  };

  if (!hasAppointment(booking)) {
    result.skipped = true;
    return result;
  }

  if (!force && booking.metadata?.[marker]) {
    result.alreadySent = true;
    return result;
  }

  // Preferences live on the customer profile. Guests have no profile and are
  // treated as opted in for the transactional messages they requested at
  // checkout; saved false values are always respected.
  const { data: profile } = booking.user_id
    ? await supabaseAdmin
        .from('profiles')
        .select('email, phone_number, preferences')
        .eq('id', booking.user_id)
        .maybeSingle()
    : { data: null };

  const preferences = profile?.preferences || {};
  const emailAllowed = preferences.email_updates !== false;
  const smsAllowed = preferences.sms_updates !== false;
  const email = (booking.customer_email || profile?.email || '').trim();
  const phone = (booking.tech_contact_phone || profile?.phone_number || '').trim();
  const name = customerName(booking);

  const copy = {
    confirmation: {
      headline: 'Your appointment is confirmed',
      intro: 'your installation appointment is confirmed. Here are the details we have on file.',
      subject: 'Appointment confirmed — MAPmobile CO',
    },
    reminder: {
      headline: 'Your appointment is tomorrow',
      intro: 'this is a reminder that your installation appointment is scheduled for tomorrow.',
      subject: 'Appointment reminder — MAPmobile CO',
    },
    reschedule: {
      headline: 'Your appointment has been updated',
      intro: 'your installation appointment has a new date or time. Here is the updated schedule.',
      subject: 'Appointment updated — MAPmobile CO',
    },
  }[kind];
  const { headline, intro, subject } = copy;

  if (email && !emailAllowed) result.suppressed.push('email');
  if (phone && !smsAllowed) result.suppressed.push('sms');

  if (email && emailAllowed && !isEmailConfigured()) {
    result.errors.push('RESEND_API_KEY is not configured');
  }
  if (phone && smsAllowed && !isSmsConfigured()) {
    result.errors.push('SURGE_API_KEY is not configured');
  }

  if (email && emailAllowed && isEmailConfigured()) {
    try {
      // Guests get a signed tracking link instead of an account they do not have.
      const trackUrl = booking.user_id
        ? undefined
        : `${SITE_URL}/track/${booking.id}?token=${encodeURIComponent(
            await createBookingToken(booking.id, 90 * 24 * 60 * 60)
          )}`;

      await sendEmail({
        to: email,
        subject,
        html: emailHtml({
          heading: headline,
          preview: `${headline} — ${whenLabel(booking)}`,
          intro,
          booking,
          trackUrl,
        }),
      });
      result.email = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Email failed';
      result.errors.push(message);
      console.error(`${kind} email failed for booking ${booking.id}:`, error);
    }
  }

  if (phone && smsAllowed && toE164(phone) && isSmsConfigured()) {
    try {
      const message =
        kind === 'confirmation'
          ? await sendBookingConfirmationSms({
              phone,
              customerName: name,
              bookingDate: booking.booking_date,
              scheduledTime: booking.scheduled_time,
              totalAmount: Number(booking.total_amount || 0),
              paidAmount: Number(booking.paid_amount || 0),
            })
          : kind === 'reminder'
            ? await sendAppointmentReminderSms({
                phone,
                customerName: name,
                bookingDate: booking.booking_date,
                scheduledTime: booking.scheduled_time,
                totalAmount: Number(booking.total_amount || 0),
                paidAmount: Number(booking.paid_amount || 0),
              })
            : await sendAppointmentUpdateSms({
                phone,
                customerName: name,
                bookingDate: booking.booking_date,
                scheduledTime: booking.scheduled_time,
              });

      result.sms = Boolean(message);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'SMS failed';
      result.errors.push(message);
      console.error(`${kind} SMS failed for booking ${booking.id}:`, error);
    }
  }

  if (result.email || result.sms) {
    await markNotification(booking, marker);
  }

  return result;
}

/** Send the appointment confirmation by every configured channel. */
export function sendAppointmentConfirmation(
  booking: AppointmentNotificationBooking
): Promise<AppointmentNotificationResult> {
  return deliver(booking, 'confirmation', 'appointment_confirmation_sent_at');
}

/** Send the day-before appointment reminder by every configured channel. */
export function sendAppointmentReminder(
  booking: AppointmentNotificationBooking
): Promise<AppointmentNotificationResult> {
  return deliver(booking, 'reminder', 'appointment_reminder_sent_at');
}

/**
 * Send an updated appointment notice after an admin changes the time, and
 * clear the old reminder marker so the rescheduled appointment gets a new one.
 */
export async function sendAppointmentReschedule(
  booking: AppointmentNotificationBooking
): Promise<AppointmentNotificationResult> {
  const { data: current } = await supabaseAdmin
    .from('bookings')
    .select('metadata')
    .eq('id', booking.id)
    .maybeSingle();

  const { error } = await supabaseAdmin
    .from('bookings')
    .update({
      metadata: {
        ...(booking.metadata || {}),
        ...(current?.metadata || {}),
        appointment_reminder_sent_at: null,
      },
    })
    .eq('id', booking.id);

  if (error) {
    console.error(`Failed to reset reminder marker for booking ${booking.id}:`, error);
  }

  return deliver(booking, 'reschedule', 'appointment_reschedule_sent_at', true);
}

/**
 * Calendar date used to find tomorrow's appointments. Date-only values are
 * stored at UTC midnight, while selected dates carry a local time; handle both
 * without shifting the appointment to the previous day.
 */
export function appointmentDayKey(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';

  const isUtcMidnight =
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0;

  return new Intl.DateTimeFormat('en-CA', {
    timeZone: isUtcMidnight ? 'UTC' : TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
