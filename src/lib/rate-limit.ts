import { supabaseAdmin } from "./supabase-admin";
import { rateLimit as memoryRateLimit, type RateLimitResult } from "./request-guard";

/**
 * Rate limit shared by every worker.
 *
 * Counters live in Postgres (see scripts/sql/rate-limit.sql), so the window
 * survives isolate recycling and is the same for all of them. If the database
 * is unreachable we fall back to the in-memory window rather than failing the
 * request: a payment or a chat message should not break because the limiter is
 * down, and the fallback still dampens a single abusive client.
 */
export async function checkRateLimit(
  bucket: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const windowSeconds = Math.max(1, Math.round(windowMs / 1000));

  try {
    const { data, error } = await supabaseAdmin.rpc("bump_rate_limit", {
      p_bucket: bucket,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });

    if (error) throw error;

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) throw new Error("bump_rate_limit returned no row");

    return {
      ok: Boolean(row.allowed),
      retryAfter: Number(row.retry_after) || 1,
      remaining: Number(row.remaining) || 0,
    };
  } catch (error) {
    console.error("Durable rate limit unavailable, using memory fallback:", error);
    return memoryRateLimit(bucket, limit, windowMs);
  }
}
