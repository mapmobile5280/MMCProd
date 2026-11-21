import Surge from '@surgeapi/node';

/**
 * Surge SMS client (server-side only).
 *
 * Credentials come from the environment:
 *   SURGE_API_KEY    - API key from hq.surge.app -> API Keys
 *   SURGE_ACCOUNT_ID - optional; only needed when the key can see more than
 *                      one account. Otherwise the first account is used.
 *
 * Nothing here ever runs in the browser.
 */
let surge: Surge | null = null;
let resolvedAccountId: string | null = null;

function client(): Surge {
  if (!surge) surge = new Surge({ apiKey: process.env.SURGE_API_KEY });
  return surge;
}

export function isSmsConfigured(): boolean {
  return Boolean(process.env.SURGE_API_KEY);
}

/** Surge sends are billed to an account, so resolve one from the key if needed. */
async function accountId(): Promise<string> {
  const configured = process.env.SURGE_ACCOUNT_ID?.trim();
  if (configured) return configured;
  if (resolvedAccountId) return resolvedAccountId;

  const page = await client().accounts.list();
  const account = page.data[0];
  if (!account) {
    throw new Error('No Surge account found for SURGE_API_KEY; set SURGE_ACCOUNT_ID');
  }

  resolvedAccountId = account.id;
  return resolvedAccountId;
}

/** Surge only delivers to E.164 numbers, so normalise the formats we collect. */
export function toE164(phone: string | null | undefined): string | null {
  const raw = (phone || '').trim();
  if (!raw) return null;

  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  if (raw.startsWith('+')) return digits.length >= 8 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length >= 8 ? `+${digits}` : null;
}

interface SendSmsOptions {
  to: string;
  body: string;
  metadata?: Record<string, string>;
}

/** Send a text through Surge and return the created message. */
export async function sendSms({ to, body, metadata }: SendSmsOptions) {
  if (!process.env.SURGE_API_KEY) {
    throw new Error('SURGE_API_KEY is not configured');
  }

  const recipient = toE164(to);
  if (!recipient) {
    throw new Error(`Invalid phone number for SMS: ${to}`);
  }

  try {
    const account = await accountId();
    return await client().messages.create(account, { to: recipient, body, metadata });
  } catch (error) {
    console.error('Surge SMS error:', error);
    throw error;
  }
}

interface BookingConfirmationSmsOptions {
  phone: string | null | undefined;
  customerName?: string | null;
  bookingDate?: string | null;
  scheduledTime?: string | null;
  totalAmount?: number | null;
  paidAmount?: number | null;
}

function formatBookingDate(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-US', {
    timeZone: 'America/Denver',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function formatWindow(time?: string | null): string | null {
  if (!time) return null;
  const start = time.split('-')[0]?.trim();
  const hour = parseInt(start || '', 10);
  if (Number.isNaN(hour)) return null;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:00 ${suffix}`;
}

/**
 * Text the customer that their appointment is confirmed. Returns null when SMS
 * is not configured or the booking has no usable phone number, so callers can
 * fire this without guarding every field themselves.
 */
export async function sendBookingConfirmationSms({
  phone,
  customerName,
  bookingDate,
  scheduledTime,
  totalAmount,
  paidAmount,
}: BookingConfirmationSmsOptions) {
  if (!isSmsConfigured() || !toE164(phone)) return null;

  const firstName = (customerName || '').trim().split(/\s+/)[0];
  const when = [formatBookingDate(bookingDate), formatWindow(scheduledTime)]
    .filter(Boolean)
    .join(' at ');

  const lines = [`MAPmobile: Hi ${firstName || 'there'}, your appointment is confirmed.`];
  if (when) lines.push(`When: ${when}.`);
  if (typeof totalAmount === 'number') {
    const paid = typeof paidAmount === 'number' ? paidAmount : 0;
    const balance = Math.max(0, Math.round((totalAmount - paid) * 100) / 100);
    if (balance > 0) lines.push(`Balance due at your appointment: $${balance.toFixed(2)}.`);
  }
  lines.push('We will text you when your technician is on the way.');
  lines.push('Reply STOP to opt out.');

  return sendSms({ to: phone as string, body: lines.join(' ') });
}

interface AppointmentReminderSmsOptions {
  phone: string | null | undefined;
  customerName?: string | null;
  bookingDate?: string | null;
  scheduledTime?: string | null;
  totalAmount?: number | null;
  paidAmount?: number | null;
}

/** Text the customer a reminder the day before their appointment. */
export async function sendAppointmentReminderSms({
  phone,
  customerName,
  bookingDate,
  scheduledTime,
  totalAmount,
  paidAmount,
}: AppointmentReminderSmsOptions) {
  if (!isSmsConfigured() || !toE164(phone)) return null;

  const firstName = (customerName || '').trim().split(/\s+/)[0];
  const when = [formatBookingDate(bookingDate), formatWindow(scheduledTime)]
    .filter(Boolean)
    .join(' at ');

  const lines = [
    `MAPmobile: Hi ${firstName || 'there'}, reminder that your appointment is tomorrow${when ? `, ${when}` : ''}.`,
  ];
  if (typeof totalAmount === 'number') {
    const paid = typeof paidAmount === 'number' ? paidAmount : 0;
    const balance = Math.max(0, Math.round((totalAmount - paid) * 100) / 100);
    if (balance > 0) lines.push(`Balance due at your appointment: $${balance.toFixed(2)}.`);
  }
  lines.push('We will text you when your technician is on the way.');
  lines.push('Reply STOP to opt out.');

  return sendSms({ to: phone as string, body: lines.join(' ') });
}

/** Text the customer when an admin changes the appointment time. */
export async function sendAppointmentUpdateSms({
  phone,
  customerName,
  bookingDate,
  scheduledTime,
}: Omit<AppointmentReminderSmsOptions, 'totalAmount' | 'paidAmount'>) {
  if (!isSmsConfigured() || !toE164(phone)) return null;

  const firstName = (customerName || '').trim().split(/\s+/)[0];
  const when = [formatBookingDate(bookingDate), formatWindow(scheduledTime)]
    .filter(Boolean)
    .join(' at ');

  return sendSms({
    to: phone as string,
    body: `MAPmobile: Hi ${firstName || 'there'}, your appointment has been updated${when ? ` to ${when}` : ''}. Reply STOP to opt out.`,
  });
}
