/**
 * Guest access without an account.
 *
 * The customer quotes the short booking number from their receipt, we email an
 * 8-digit code, and a correct code is exchanged for the same signed tracking
 * token the confirmation email carries. Codes are stored hashed, single-use and
 * expiring, so a leaked database row cannot be replayed.
 */

export const GUEST_CODE_TTL_MINUTES = 10;
export const GUEST_CODE_MAX_ATTEMPTS = 5;
export const GUEST_TOKEN_TTL_SECONDS = 120 * 24 * 60 * 60;

/** First eight hex characters of a booking id, as printed on receipts. */
export function normalizeBookingNumber(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/[^0-9a-zA-Z]/g, "")
    .toUpperCase()
    .slice(0, 8);
}

export function generateGuestCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => String(byte % 10)).join("");
}

/**
 * Booking numbers are a prefix of the id, so a collision is possible. Exactly
 * one match may be used; anything else is refused rather than guessed at.
 */
export function resolveBookingNumberMatch<T extends { id: string }>(
  rows: T[] | null | undefined
): { booking: T | null; ambiguous: boolean } {
  const matches = rows ?? [];
  if (matches.length === 1) return { booking: matches[0], ambiguous: false };
  if (matches.length > 1) return { booking: null, ambiguous: true };
  return { booking: null, ambiguous: false };
}

export const AMBIGUOUS_BOOKING_NUMBER =
  "More than one order starts with that number. Sign in with your email to see your orders.";

function signingSecret(): string {
  return process.env.BOOKING_ACCESS_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
}

function base64url(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** HMAC of the booking and code: the database never sees the digits. */
export async function hashGuestCode(bookingId: string, code: string): Promise<string> {
  const secret = signingSecret();
  if (!secret) throw new Error("Guest access is not configured");

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`guest-code.v1.${bookingId}.${code}`)
  );

  return base64url(digest);
}
