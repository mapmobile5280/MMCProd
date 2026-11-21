/**
 * Canonical public origin, used for links we hand to customers (email buttons,
 * assistant answers, redirects).
 *
 * Order of preference:
 *   1. NEXT_PUBLIC_SITE_URL — set per deployment (custom domain).
 *   2. VERCEL_PROJECT_PRODUCTION_URL — the project's production domain.
 *   3. VERCEL_URL — this deployment's own hostname.
 *   4. The incoming request's origin.
 *
 * Never a hardcoded hostname: a stale default silently sends people to a domain
 * that may no longer exist.
 */
function normaliseOrigin(value?: string | null): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    return new URL(withProtocol).origin;
  } catch {
    return null;
  }
}

export function siteOrigin(request?: Request): string {
  return (
    normaliseOrigin(process.env.NEXT_PUBLIC_SITE_URL) ||
    normaliseOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL) ||
    normaliseOrigin(process.env.VERCEL_URL) ||
    normaliseOrigin(request?.url) ||
    "http://localhost:3000"
  );
}
