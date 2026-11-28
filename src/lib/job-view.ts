/** Shared formatting and status helpers for the customer job pages. */

import { formatActivityDay, formatCalendarDay } from "@/lib/datetime";

export function money(value: number | string | null | undefined) {
  const amount = Number(value || 0);
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function bookingRef(id: string | null | undefined) {
  return id ? `#${String(id).slice(0, 8).toUpperCase()}` : "—";
}

/**
 * The appointment day is a calendar date, not an instant: converting it would
 * show the day before for anyone west of UTC.
 */
export function formatDay(value: string | null | undefined) {
  if (!value) return "Not scheduled";
  const day = formatCalendarDay(value);
  return day === "—" ? "Not scheduled" : day;
}

/** An instant (order placed, payment taken) on the reader's own clock. */
export function formatStamp(value: string | null | undefined) {
  if (!value) return "—";
  return formatActivityDay(value);
}

export function vehicleLabel(booking: any) {
  const vehicle = booking?.vehicle;
  if (vehicle) {
    const parts = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean);
    if (parts.length) return parts.join(" ");
  }
  const inline = [booking?.vehicle_year, booking?.vehicle_make, booking?.vehicle_model].filter(Boolean);
  return inline.length ? inline.join(" ") : null;
}

const STATUS_STYLES: Record<string, { label: string; className: string }> = {
  pending: { label: "Pending", className: "border-amber-400/30 bg-amber-400/10 text-amber-300" },
  confirmed: { label: "Confirmed", className: "border-primary/30 bg-primary/10 text-primary" },
  scheduled: { label: "Scheduled", className: "border-primary/30 bg-primary/10 text-primary" },
  assigned: { label: "Technician assigned", className: "border-primary/30 bg-primary/10 text-primary" },
  en_route: { label: "Technician en route", className: "border-cyan-400/30 bg-cyan-400/10 text-cyan-300" },
  arrived: { label: "Technician on site", className: "border-cyan-400/30 bg-cyan-400/10 text-cyan-300" },
  in_progress: { label: "Installation in progress", className: "border-cyan-400/30 bg-cyan-400/10 text-cyan-300" },
  completed: { label: "Completed", className: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" },
  cancelled: { label: "Cancelled", className: "border-red-400/30 bg-red-400/10 text-red-300" },
};

export function statusMeta(status: string | null | undefined) {
  if (!status) return { label: "Pending", className: STATUS_STYLES.pending.className };
  const known = STATUS_STYLES[status];
  if (known) return known;
  return {
    label: status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    className: "border-white/15 bg-white/5 text-foreground/60",
  };
}

export function paymentMeta(paymentStatus: string | null | undefined) {
  if (paymentStatus === "paid") {
    return { label: "Paid in full", className: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" };
  }
  if (paymentStatus === "partial" || paymentStatus === "deposit_paid") {
    return { label: "Deposit paid", className: "border-amber-400/30 bg-amber-400/10 text-amber-300" };
  }
  if (paymentStatus === "refunded") {
    return { label: "Refunded", className: "border-white/15 bg-white/5 text-foreground/60" };
  }
  return { label: "Payment due", className: "border-amber-400/30 bg-amber-400/10 text-amber-300" };
}

export function planLabel(plan: string | null | undefined) {
  switch (plan) {
    case "full":
      return "Paid in full";
    case "deposit":
      return "30% down payment";
    case "arrival":
      return "30% down + arrival fee";
    case "partial":
      return "Partial payment";
    default:
      return "Payment";
  }
}

export type TimelineStep = {
  key: string;
  label: string;
  detail: string;
  state: "done" | "current" | "todo";
};

/**
 * The customer-facing journey for one booking. States come from the booking
 * status and the amount already paid, so a job with a deposit shows the
 * appointment as booked while the balance stays flagged as owed.
 */
export function jobTimeline(booking: any): TimelineStep[] {
  const status = String(booking?.status || "pending");
  const paid = Number(booking?.paid_amount || 0);
  const total = Number(booking?.total_amount || 0);
  const hasAppointment = Boolean(booking?.booking_date) && booking?.scheduled_time !== "No Installation";
  const inProgress = ["in_progress", "arrived", "en_route"].includes(status);
  const completed = status === "completed";
  const cancelled = status === "cancelled";

  const steps: TimelineStep[] = [
    {
      key: "placed",
      label: "Order placed",
      detail: formatStamp(booking?.created_at),
      state: "done",
    },
    {
      key: "payment",
      label: paid >= total - 0.004 && total > 0 ? "Paid in full" : "Payment received",
      detail: paid > 0 ? `${money(paid)} paid` : "Awaiting payment",
      state: paid > 0 ? "done" : "current",
    },
    {
      key: "scheduled",
      label: hasAppointment ? "Installation scheduled" : "Shipping order",
      detail: hasAppointment
        ? `${formatDay(booking?.booking_date)} · ${booking?.scheduled_time}`
        : "Ships once the balance is settled",
      state: hasAppointment ? "done" : paid > 0 ? "current" : "todo",
    },
    {
      key: "install",
      label: "Installation day",
      detail: completed ? "Work complete" : inProgress ? "Technician on the job" : "We will confirm the arrival window",
      state: completed ? "done" : inProgress ? "current" : "todo",
    },
    {
      key: "done",
      label: "Job complete",
      detail: completed ? "Wrapped and checked" : "Warranty starts here",
      state: completed ? "done" : "todo",
    },
  ];

  if (cancelled) {
    return steps.map((step, index) =>
      index === 0 ? step : { ...step, state: "todo" as const }
    );
  }

  return steps;
}
