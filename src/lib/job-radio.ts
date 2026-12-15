import { createHmac } from "crypto";
import { ARRIVAL_RADIUS_MILES, distanceMiles } from "@/lib/tech-tracking";

/**
 * Shared rules for the job's live audio links.
 *
 * The hold-to-talk radio and the full-duplex internet call both join a channel
 * named from an HMAC of the booking id, so the public topic cannot be guessed.
 * Both links close once the technician is on site or the job ends.
 */
const ARCHIVED_PHASES = ["arrived", "in_progress", "completed"];

function signingSecret() {
  return (
    process.env.BOOKING_ACCESS_SECRET ||
    process.env.TECH_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  );
}

export function radioChannelFor(bookingId: string) {
  const signature = createHmac("sha256", signingSecret())
    .update(`job-radio:${bookingId}`)
    .digest("hex")
    .slice(0, 24);
  return `job-radio-${bookingId.slice(0, 8)}-${signature}`;
}

export function radioIsArchived(input: {
  phase?: string | null;
  status?: string | null;
  bookingId: string;
  destination: { latitude: number | null; longitude: number | null };
  fix: { latitude: number | null; longitude: number | null; booking_id?: string | null } | null;
}) {
  if (ARCHIVED_PHASES.includes(String(input.phase || ""))) return true;
  if (["completed", "cancelled"].includes(String(input.status || ""))) return true;
  const { destination, fix } = input;
  if (
    fix &&
    destination.latitude !== null &&
    destination.longitude !== null &&
    fix.latitude !== null &&
    fix.longitude !== null &&
    (!fix.booking_id || fix.booking_id === input.bookingId)
  ) {
    const miles = distanceMiles(
      Number(fix.latitude),
      Number(fix.longitude),
      Number(destination.latitude),
      Number(destination.longitude)
    );
    if (miles <= ARRIVAL_RADIUS_MILES) return true;
  }
  return false;
}
