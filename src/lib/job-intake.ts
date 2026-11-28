import { scheduledStart } from "./auto-dispatch";

/**
 * Validation and normalisation for a manually created job.
 *
 * The hub needs to put a job on the board without going through checkout — a
 * phone booking, a walk-in, a warranty re-visit. That path bypasses every check
 * the customer flow performs, so the rules live here, pure and tested, rather
 * than being scattered through the route handler.
 */

export type PaymentStatus = "paid" | "partial" | "unpaid";
export type AssignmentMode = "auto" | "tech" | "unassigned";

export interface JobIntakeInput {
  customerLegalName?: string;
  customerPreferredName?: string;
  customerPhone?: string;
  customerEmail?: string;
  serviceId?: string | null;
  customServiceName?: string;
  customServicePrice?: number | string | null;
  vehicleYear?: string | number | null;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleType?: string;
  street?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  date?: string;
  time?: string;
  durationMinutes?: number | string | null;
  totalAmount?: number | string | null;
  paidAmount?: number | string | null;
  paymentStatus?: string;
  paymentMethod?: string;
  assignmentMode?: string;
  techId?: string | null;
  notes?: string;
}

export interface NormalizedJob {
  customerLegalName: string;
  customerPreferredName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  serviceId: string | null;
  customServiceName: string | null;
  customServicePrice: number | null;
  vehicleYear: number | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleType: string | null;
  street: string;
  city: string;
  state: string;
  zipCode: string | null;
  latitude: number | null;
  longitude: number | null;
  date: string;
  time: string;
  startIso: string;
  durationMinutes: number;
  totalAmount: number;
  paidAmount: number;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  assignmentMode: AssignmentMode;
  techId: string | null;
  notes: string | null;
}

export interface FieldError {
  field: string;
  message: string;
}

export interface IntakeResult {
  errors: FieldError[];
  value: NormalizedJob | null;
}

const PAYMENT_METHODS = new Set(["card", "cash", "check", "invoice", "arrival"]);
const ASSIGNMENT_MODES = new Set<AssignmentMode>(["auto", "tech", "unassigned"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown): string | null {
  const trimmed = text(value);
  return trimmed === "" ? null : trimmed;
}

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

/** "9:00 AM", "09:00", "14:30" → "09:00 AM" / "02:30 PM". */
export function normalizeTimeLabel(raw: string): string | null {
  const value = raw.trim();

  const meridiem = value.match(/^(\d{1,2}):?(\d{2})?\s*(am|pm)$/i);
  const twentyFour = value.match(/^(\d{1,2}):(\d{2})$/);

  let hours: number;
  let minutes: number;

  if (meridiem) {
    hours = parseInt(meridiem[1], 10);
    minutes = meridiem[2] ? parseInt(meridiem[2], 10) : 0;
    const pm = meridiem[3].toLowerCase() === "pm";
    if (pm && hours < 12) hours += 12;
    if (!pm && hours === 12) hours = 0;
  } else if (twentyFour) {
    hours = parseInt(twentyFour[1], 10);
    minutes = parseInt(twentyFour[2], 10);
  } else {
    return null;
  }

  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

  const suffix = hours >= 12 ? "PM" : "AM";
  const display = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(display).padStart(2, "0")}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

/**
 * Validates a manual job. Returns every problem at once so the form can mark
 * the offending inputs rather than failing one field at a time.
 */
export function normalizeJobIntake(input: JobIntakeInput): IntakeResult {
  const errors: FieldError[] = [];

  const customerLegalName = text(input.customerLegalName);
  if (!customerLegalName) {
    errors.push({ field: "customerLegalName", message: "Customer name is required." });
  }

  const serviceId = optionalText(input.serviceId);
  const customServiceName = optionalText(input.customServiceName);
  const customServicePrice = number(input.customServicePrice);

  if (!serviceId && !customServiceName) {
    errors.push({
      field: "serviceId",
      message: "Pick a catalogue service or name a custom one.",
    });
  }
  if (!serviceId && customServiceName && customServicePrice == null) {
    errors.push({
      field: "customServicePrice",
      message: "A custom service needs a price.",
    });
  }

  const street = text(input.street);
  const city = text(input.city);
  const state = text(input.state);
  if (!street) errors.push({ field: "street", message: "Street is required." });
  if (!city) errors.push({ field: "city", message: "City is required." });
  if (!state) errors.push({ field: "state", message: "State is required." });

  const date = text(input.date);
  let time = "";
  let startIso = "";

  if (!DATE_ONLY.test(date)) {
    errors.push({ field: "date", message: "Use a calendar date (YYYY-MM-DD)." });
  }

  const timeLabel = normalizeTimeLabel(text(input.time));
  if (!timeLabel) {
    errors.push({ field: "time", message: "Use a time like 09:00 AM." });
  } else {
    time = timeLabel;
    if (DATE_ONLY.test(date)) {
      const start = scheduledStart(`${date}T00:00:00`, timeLabel);
      if (Number.isNaN(start.getTime())) {
        errors.push({ field: "date", message: "That date and time cannot be combined." });
      } else {
        startIso = start.toISOString();
      }
    }
  }

  const duration = number(input.durationMinutes);
  const durationMinutes = duration != null && duration >= 15 ? Math.round(duration) : 120;

  const total = number(input.totalAmount);
  const totalAmount = total != null && total >= 0 ? Math.round(total * 100) / 100 : NaN;
  if (!Number.isFinite(totalAmount)) {
    errors.push({ field: "totalAmount", message: "Total must be a positive amount." });
  }

  const paid = number(input.paidAmount);
  const paidAmount = paid != null && paid >= 0 ? Math.round(paid * 100) / 100 : 0;

  if (Number.isFinite(totalAmount) && paidAmount > totalAmount) {
    errors.push({
      field: "paidAmount",
      message: "Paid amount cannot exceed the total.",
    });
  }

  const requestedStatus = text(input.paymentStatus).toLowerCase();
  let paymentStatus: PaymentStatus;
  if (requestedStatus === "paid" || requestedStatus === "partial" || requestedStatus === "unpaid") {
    paymentStatus = requestedStatus;
  } else if (Number.isFinite(totalAmount) && totalAmount > 0 && paidAmount >= totalAmount) {
    paymentStatus = "paid";
  } else if (paidAmount > 0) {
    paymentStatus = "partial";
  } else {
    paymentStatus = "unpaid";
  }

  const method = text(input.paymentMethod).toLowerCase();
  const paymentMethod = PAYMENT_METHODS.has(method) ? method : "arrival";

  const mode = text(input.assignmentMode).toLowerCase() as AssignmentMode;
  const assignmentMode: AssignmentMode = ASSIGNMENT_MODES.has(mode) ? mode : "auto";
  const techId = optionalText(input.techId);

  if (assignmentMode === "tech" && !techId) {
    errors.push({ field: "techId", message: "Choose the technician to assign." });
  }

  const email = optionalText(input.customerEmail);
  if (email && !EMAIL.test(email)) {
    errors.push({ field: "customerEmail", message: "That email address looks wrong." });
  }

  const latitude = number(input.latitude);
  const longitude = number(input.longitude);

  const value: NormalizedJob = {
    customerLegalName,
    customerPreferredName: optionalText(input.customerPreferredName),
    customerPhone: optionalText(input.customerPhone),
    customerEmail: email,
    serviceId,
    customServiceName,
    customServicePrice,
    vehicleYear: number(input.vehicleYear),
    vehicleMake: optionalText(input.vehicleMake),
    vehicleModel: optionalText(input.vehicleModel),
    vehicleType: optionalText(input.vehicleType),
    street,
    city,
    state,
    zipCode: optionalText(input.zipCode),
    latitude: latitude ?? null,
    longitude: longitude ?? null,
    date,
    time,
    startIso,
    durationMinutes,
    totalAmount,
    paidAmount,
    paymentStatus,
    paymentMethod,
    assignmentMode,
    techId,
    notes: optionalText(input.notes),
  };

  return { errors, value: errors.length === 0 ? value : null };
}
