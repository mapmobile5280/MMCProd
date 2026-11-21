import { NextResponse } from "next/server";
import { callerKey, isSameOrigin } from "@/lib/request-guard";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Origin check + shared rate limit for the unauthenticated payment endpoints.
 *
 * They all answer same-site browsers only, and count against a durable bucket
 * so a scripted caller cannot mint Stripe objects or probe booking ids at will.
 */
export async function guardPaymentRequest(
  request: Request,
  options: { bucket: string; limit?: number; windowMs?: number }
): Promise<NextResponse | null> {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const limit = await checkRateLimit(
    `${options.bucket}:${callerKey(request)}`,
    options.limit ?? 20,
    options.windowMs ?? 60_000
  );

  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  return null;
}
