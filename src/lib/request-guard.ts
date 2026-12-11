/**
 * Cheap guards for the public (unauthenticated) API routes.
 *
 * Both helpers are deliberately dependency-free so they run on the worker
 * runtime without touching the database.
 */

/** Best-effort caller identity for rate limiting. */
export function callerKey(request: Request): string {
  const headers = request.headers;
  return (
    headers.get("cf-connecting-ip") ||
    headers.get("x-real-ip") ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

const buckets = new Map<string, number[]>();

export interface RateLimitResult {
  ok: boolean;
  retryAfter: number;
  remaining: number;
}

/**
 * Sliding-window limiter. The counters live in worker memory, so the window is
 * per isolate: it stops a single abusive client hammering one route, but it is
 * not a global quota. Pair it with a Cloudflare rate-limit rule for hard caps.
 */
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  const cutoff = now - windowMs;
  const hits = (buckets.get(key) ?? []).filter((stamp) => stamp > cutoff);

  if (hits.length >= limit) {
    const retryAfter = Math.max(1, Math.ceil((hits[0] + windowMs - now) / 1000));
    buckets.set(key, hits);
    return { ok: false, retryAfter, remaining: 0 };
  }

  hits.push(now);
  buckets.set(key, hits);

  // Keep the map from growing without bound on a long-lived isolate.
  if (buckets.size > 5000) {
    for (const [bucketKey, stamps] of buckets) {
      if (!stamps.some((stamp) => stamp > cutoff)) buckets.delete(bucketKey);
    }
  }

  return { ok: true, retryAfter: 0, remaining: limit - hits.length };
}

/** Methods that change state, and therefore need a CSRF-style check. */
export function isMutatingMethod(method: string): boolean {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
}

function normaliseHost(value: string): string {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return value.trim().toLowerCase();
  }
}

/**
 * Rejects cross-site callers. Browsers always send Origin on a cross-origin
 * fetch, so this stops another site from scripting these endpoints; direct
 * scripted calls with no Origin are left to the rate limiter.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  // Behind a proxy (cloud previews, load balancers) request.url is the internal
  // address while Origin is the public host, so the forwarded host is the only
  // honest comparison. In direct deployments it is absent and url is used.
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const hostHeader = forwardedHost || request.headers.get("host") || "";
  const requestHost = normaliseHost(hostHeader || request.url);
  const siteHost = process.env.NEXT_PUBLIC_SITE_URL
    ? normaliseHost(process.env.NEXT_PUBLIC_SITE_URL)
    : null;

  if (origin) {
    if (origin === "null") return false;
    const originHost = normaliseHost(origin);
    if (originHost === requestHost) return true;
    if (siteHost !== null && originHost === siteHost) return true;
    // A proxy can rewrite both Host and x-forwarded-host to its internal
    // address (cloud previews do), leaving no host to compare with. The browser
    // still labels the request itself, and only a same-origin fetch carries
    // this value, so it is a safe second signal — not a replacement for the
    // host check above.
    return request.headers.get("sec-fetch-site") === "same-origin";
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;

  return true;
}
