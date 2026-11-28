import { randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * The token behind a customer tracking link.
 *
 * 24 random bytes, url-safe: the link is meant to be forwarded by text or email,
 * so it has to be unguessable on its own — it is the only credential a customer
 * needs. It is also revocable: clearing the column turns the link off, which is
 * what happens when a job is cancelled.
 */
export function newTrackingToken() {
  return randomBytes(24).toString("base64url");
}

/** Existing token for a job, or a fresh one written to the row. */
export async function ensureTrackingToken(bookingId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("bookings")
    .select("id, tracking_token")
    .eq("id", bookingId)
    .maybeSingle();

  if (!data) return null;
  if (data.tracking_token) return String(data.tracking_token);

  const token = newTrackingToken();
  const { error } = await supabaseAdmin
    .from("bookings")
    .update({ tracking_token: token })
    .eq("id", bookingId)
    .is("tracking_token", null);

  if (error) return null;

  // A concurrent request may have won the race; read back whatever is stored.
  const { data: after } = await supabaseAdmin
    .from("bookings")
    .select("tracking_token")
    .eq("id", bookingId)
    .maybeSingle();
  return after?.tracking_token ? String(after.tracking_token) : token;
}

/** Resolves a public token to the job it belongs to. */
export async function bookingByTrackingToken(token: string) {
  if (!token || token.length < 16) return null;
  const { data } = await supabaseAdmin
    .from("bookings")
    .select("id, tracking_token, status")
    .eq("tracking_token", token)
    .maybeSingle();
  return data ?? null;
}

export function trackingUrl(token: string, origin?: string) {
  const base = (origin || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  return `${base}/t/${token}`;
}
