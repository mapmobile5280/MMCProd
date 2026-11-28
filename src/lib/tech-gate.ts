/**
 * The technician surface's network-boundary rule, kept pure so it can be tested
 * without importing the Next.js request runtime.
 *
 * `proxy.ts` resolves the credentials and asks this function what to do; the
 * routes still re-verify everything, so a bug here can only over-enter the
 * coarse gate, never grant data access on its own.
 */

export const TECH_LOGIN_PATH = "/technician";

export type TechGateDecision =
  | { kind: "pass" }
  | { kind: "redirect"; to: string }
  | { kind: "unauthorized" };

export function isTechPage(pathname: string): boolean {
  // The login page itself must stay reachable, or the redirect loops.
  return pathname.startsWith(`${TECH_LOGIN_PATH}/`);
}

export function isTechApi(pathname: string): boolean {
  return (
    pathname.startsWith("/api/tech/") || pathname.startsWith("/api/admin/staff/")
  );
}

export function decideTechGate(input: {
  pathname: string;
  hasHubSession: boolean;
  hasBearerToken: boolean;
}): TechGateDecision {
  const { pathname, hasHubSession, hasBearerToken } = input;

  if (!isTechPage(pathname) && !isTechApi(pathname)) {
    return { kind: "pass" };
  }

  if (hasHubSession || hasBearerToken) {
    return { kind: "pass" };
  }

  // An API caller gets JSON, not an HTML login page.
  if (isTechApi(pathname)) {
    return { kind: "unauthorized" };
  }

  return { kind: "redirect", to: TECH_LOGIN_PATH };
}
