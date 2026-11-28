/**
 * Technician hub session cookie.
 *
 * The hub used to keep its signed token in localStorage, where any script on the
 * origin could read it. It now travels in an HttpOnly cookie: script cannot read
 * it, and the browser sends it on same-origin requests, so `staffFetch` no longer
 * has to attach a header by hand.
 *
 * Production uses the `__Host-` prefix, which browsers only honour for a Secure,
 * host-only, `Path=/` cookie — exactly the shape we want. Local development runs
 * over plain http on some hosts, where a `__Host-` cookie would be rejected, so
 * the unprefixed name is used there. Readers accept both so a cookie set in one
 * environment is never silently ignored.
 */

const PROD_COOKIE = "__Host-tech_session";
const DEV_COOKIE = "tech_session";

export const TECH_COOKIE_NAMES = [PROD_COOKIE, DEV_COOKIE] as const;

function isProduction() {
  return process.env.NODE_ENV === "production";
}

function activeCookieName() {
  return isProduction() ? PROD_COOKIE : DEV_COOKIE;
}

/** Reads the hub session token from a request's Cookie header. */
export function readTechCookie(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;

  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    if (!TECH_COOKIE_NAMES.includes(name as (typeof TECH_COOKIE_NAMES)[number])) continue;
    const value = part.slice(index + 1).trim();
    if (value) return decodeURIComponent(value);
  }

  return null;
}

/** Serialises the Set-Cookie value for a freshly minted hub session. */
export function techSessionCookie(token: string, expiresAt: number): string {
  const maxAge = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const parts = [
    `${activeCookieName()}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (isProduction()) parts.push("Secure");
  return parts.join("; ");
}

/** Serialises the Set-Cookie value that ends a hub session. */
export function clearedTechSessionCookie(): string {
  const parts = [
    `${activeCookieName()}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isProduction()) parts.push("Secure");
  return parts.join("; ");
}
