/**
 * A same-site path taken from a `next` query parameter.
 *
 * `//host` and `/\host` both start with a slash but are protocol-relative, so
 * redirecting to them would hand the visitor to another site. Anything that is
 * not a plain in-app path falls back to the dashboard.
 */
export function safeNextPath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}
