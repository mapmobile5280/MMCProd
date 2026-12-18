/**
 * Signed access tokens for a single booking.
 *
 * A booking id on its own used to be enough to read a customer's balance and
 * mint PaymentIntents. Payment endpoints now require either the owner's
 * session or a token signed here, which is what booking links carry.
 *
 * Tokens are stateless: `<expiry>.<hmac>` with the expiry in seconds. Links
 * issued before this existed have no token, so bookings created before the
 * cutoff keep working until those customers have paid.
 */

const PREFIX = "booking.v1";
const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60;

/** Bookings created before this instant predate tokenised links. */
const LEGACY_CUTOFF = Date.parse("2026-11-21T00:00:00Z");

function signingSecret(): string {
  return process.env.BOOKING_ACCESS_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
}

function base64url(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sign(bookingId: string, expiresAt: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(signingSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${PREFIX}.${bookingId}.${expiresAt}`)
  );
  return base64url(digest);
}

/** Token for the confirmation email / redirect that follows a booking. */
export async function createBookingToken(
  bookingId: string,
  ttlSeconds: number = DEFAULT_TTL_SECONDS
): Promise<string> {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  return `${expiresAt}.${await sign(bookingId, expiresAt)}`;
}

export async function verifyBookingToken(
  bookingId: string,
  token: string | null | undefined
): Promise<boolean> {
  if (!token || !signingSecret()) return false;

  const [expiry, signature] = token.split(".");
  const expiresAt = Number(expiry);
  if (!Number.isFinite(expiresAt) || !signature || expiresAt * 1000 < Date.now()) return false;

  const expected = await sign(bookingId, expiresAt);
  if (expected.length !== signature.length) return false;

  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * May this caller pay or change the payment for this booking?
 *
 * Allowed: the owner's session, a signed booking link, a booking created in
 * the last 30 minutes (the customer was just redirected to checkout), or a
 * legacy booking whose links predate tokens. This keeps a bare booking id
 * from minting PaymentIntents or leaking the address on the job.
 */
export async function canAccessBookingPayment({
  booking,
  userId,
  token,
}: {
  booking:
    | ({
        id?: string | null;
        user_id?: string | null;
        created_at?: string | null;
        [key: string]: any;
      })
    | null;
  userId?: string | null;
  token?: string | null;
}): Promise<boolean> {
  if (!booking?.id) return false;
  if (await verifyBookingToken(String(booking.id), token)) return true;
  if (booking.user_id && userId && String(booking.user_id) === String(userId)) return true;
  return isFreshBooking(booking.created_at) || isLegacyBooking(booking.created_at);
}

/**
 * A booking created moments ago: the customer is on the checkout page the
 * booking flow just redirected them to, so no token has been issued yet.
 */
export function isFreshBooking(
  createdAt: string | null | undefined,
  windowMs = 30 * 60 * 1000
): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && Date.now() - created < windowMs;
}

/** True for bookings whose links were sent before tokens existed. */
export function isLegacyBooking(createdAt: string | null | undefined): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && created < LEGACY_CUTOFF;
}
