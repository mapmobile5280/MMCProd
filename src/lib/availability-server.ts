export interface Slot {
  time: string;
  available: boolean;
}

export interface SlotBookingRow {
  id?: string | null;
  status?: string | null;
  payment_status?: string | null;
  arrival_fee_paid?: boolean | null;
  expires_at?: string | null;
  scheduled_time?: string | null;
  booking_date?: string | null;
}

type DbClient = {
  from: (table: string) => any;
};

/** 12-hour or 24-hour clock value -> minutes after midnight. */
function parseTimePart(raw: string): number | null {
  const match = String(raw || "")
    .trim()
    .match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = Number(match[2] || 0);
  const period = match[3]?.toUpperCase();

  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes > 59) return null;
  if (period) {
    if (hours < 1 || hours > 12) return null;
    if (hours === 12) hours = 0;
    if (period === "PM") hours += 12;
  }
  if (hours < 0 || hours > 23) return null;
  return hours * 60 + minutes;
}

export function parseSlotWindow(value?: string | null): { start: number; end: number } | null {
  const text = String(value || "").trim();
  if (!text || text === "No Installation") return null;

  const parts = text.split(/\s*[-–]\s*/);
  const start = parseTimePart(parts[0]);
  if (start === null) return null;

  if (parts.length === 1) return { start, end: start + 60 };
  const end = parseTimePart(parts[1]);
  if (end === null) return null;
  return { start, end: end > start ? end : start + 60 };
}

export function slotWindowsOverlap(
  a: { start: number; end: number },
  b: { start: number; end: number }
): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * A job occupies its slot when it is confirmed/active, when it has been paid,
 * or while its checkout hold is still live. Cancelled, completed and expired
 * rows never block a new appointment.
 */
export function isBookingSlotBlocking(
  booking: SlotBookingRow,
  now: Date = new Date()
): boolean {
  const time = String(booking.scheduled_time || "").trim();
  if (!time || time === "No Installation") return false;

  const status = String(booking.status || "").trim().toLowerCase();
  if (["cancelled", "canceled", "completed", "expired", "refunded"].includes(status)) {
    return false;
  }

  if (
    String(booking.payment_status || "").toLowerCase() === "paid" ||
    booking.arrival_fee_paid === true
  ) {
    return true;
  }

  if (status === "pending") {
    const expiresAt = booking.expires_at ? new Date(booking.expires_at).getTime() : 0;
    return Number.isFinite(expiresAt) && expiresAt > now.getTime();
  }

  // Confirmed, in progress, en route, arrived and other active states.
  return Boolean(status);
}

function bookingDateKey(value: unknown): string {
  return String(value || "").slice(0, 10);
}

function parseTime(timeStr: string): number {
  const [hours, minutes] = String(timeStr).split(":").map(Number);
  return (Number(hours) || 0) * 60 + (Number(minutes) || 0);
}

function formatTime(minutesTotal: number): string {
  const hours = Math.floor(minutesTotal / 60);
  const mins = minutesTotal % 60;
  const period = hours >= 12 ? "PM" : "AM";
  const displayHours = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(displayHours).padStart(2, "0")}:${String(mins).padStart(2, "0")} ${period}`;
}

function denverNow(now: Date) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(now)) parts[part.type] = part.value;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export async function getAvailableSlotsForDate(
  db: DbClient,
  dateKey: string,
  now: Date = new Date()
): Promise<Slot[]> {
  const dayOfWeek = new Date(`${dateKey}T12:00:00.000Z`).getUTCDay();

  const { data: override, error: overrideError } = await db
    .from("availability_overrides")
    .select("*")
    .eq("override_date", dateKey)
    .maybeSingle();
  if (overrideError) throw new Error(`availability override lookup failed: ${overrideError.message}`);

  if (override?.is_blocked) return [];

  const { data: setting, error: settingError } = await db
    .from("availability_settings")
    .select("*")
    .eq("day_of_week", dayOfWeek)
    .eq("is_active", true)
    .maybeSingle();
  if (settingError) throw new Error(`availability settings lookup failed: ${settingError.message}`);

  if (!setting && !override) return [];

  let startTime = "09:00:00";
  let endTime = "17:00:00";
  let duration = 120;

  if (override?.start_time && override?.end_time) {
    startTime = override.start_time;
    endTime = override.end_time;
  } else if (setting) {
    startTime = setting.start_time;
    endTime = setting.end_time;
  } else {
    return [];
  }

  const configuredDuration = Number(setting?.slot_duration_minutes);
  if (Number.isFinite(configuredDuration) && configuredDuration > 0) {
    duration = configuredDuration;
  }

  const slots: string[] = [];
  let current = parseTime(startTime);
  const end = parseTime(endTime);
  while (current + duration <= end) {
    slots.push(`${formatTime(current)} - ${formatTime(current + duration)}`);
    current += duration;
  }

  const dayStart = `${dateKey}T00:00:00.000Z`;
  const dayEnd = `${dateKey}T23:59:59.999Z`;
  const { data: bookings, error: bookingsError } = await db
    .from("bookings")
    .select("scheduled_time,status,payment_status,expires_at,arrival_fee_paid,booking_date")
    .gte("booking_date", dayStart)
    .lte("booking_date", dayEnd);
  if (bookingsError) throw new Error(`booking availability lookup failed: ${bookingsError.message}`);

  const blockingWindows = (bookings || [])
    .filter(
      (booking: SlotBookingRow) =>
        bookingDateKey(booking.booking_date) === dateKey && isBookingSlotBlocking(booking, now)
    )
    .map((booking: SlotBookingRow) => parseSlotWindow(booking.scheduled_time))
    .filter(Boolean) as Array<{ start: number; end: number }>;

  const today = denverNow(now);

  return slots.map((time) => {
    const window = parseSlotWindow(time);
    let available =
      Boolean(window) &&
      !blockingWindows.some((blocked) =>
        window && slotWindowsOverlap(blocked, window)
      );

    if (available && dateKey === today.date && window && window.start < today.minutes) {
      available = false;
    }

    return { time, available };
  });
}

export async function findBookingSlotConflict(
  db: DbClient,
  input: {
    bookingDate?: string | null;
    scheduledTime?: string | null;
    excludeBookingId?: string | null;
  }
): Promise<{ conflict: boolean; error: string | null }> {
  const dateKey = bookingDateKey(input.bookingDate);
  const requested = parseSlotWindow(input.scheduledTime);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !requested) {
    return { conflict: false, error: null };
  }

  const dayStart = `${dateKey}T00:00:00.000Z`;
  const nextDay = new Date(Date.parse(dayStart) + 24 * 60 * 60 * 1000).toISOString();

  let query = db
    .from("bookings")
    .select("id,status,payment_status,arrival_fee_paid,expires_at,scheduled_time,booking_date")
    .gte("booking_date", dayStart)
    .lt("booking_date", nextDay);

  if (input.excludeBookingId) query = query.neq("id", input.excludeBookingId);

  const { data, error } = await query;
  if (error) {
    console.error("Booking slot conflict lookup failed:", error);
    return { conflict: false, error: "Could not check that time slot. Please try again." };
  }

  const now = new Date();
  const conflict = (data || []).some((booking: SlotBookingRow) => {
    if (input.excludeBookingId && booking.id === input.excludeBookingId) return false;
    if (bookingDateKey(booking.booking_date) !== dateKey) return false;
    if (!isBookingSlotBlocking(booking, now)) return false;
    const window = parseSlotWindow(booking.scheduled_time);
    return window ? slotWindowsOverlap(window, requested) : false;
  });

  return { conflict, error: null };
}
