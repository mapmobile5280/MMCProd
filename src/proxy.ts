import { NextResponse, type NextRequest } from "next/server";
import { verifyTechSessionToken } from "@/lib/tech-session";
import { readTechCookie } from "@/lib/tech-cookie";

/**
 * Network boundary in front of the technician tools.
 *
 * Next.js 16 renamed `middleware` to `proxy`, and a proxy always runs on the
 * Node.js runtime — which is why the HMAC check can live here. OpenNext's
 * Cloudflare adapter needs `nodejs_compat` for this, which the project already
 * declares.
 *
 * This is a *coarse* gate: it answers unauthenticated visitors with a redirect
 * or a 401 instead of shipping the hub's HTML. It deliberately does not decide
 * authorization — `requireStaff` re-verifies the session on every route, checks
 * the revocation counter and enforces roles.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const isPage = pathname === "/technician" ? false : pathname.startsWith("/technician/");
  const isApi =
    pathname.startsWith("/api/tech/") || pathname.startsWith("/api/admin/staff/");
  if (!isPage && !isApi) return NextResponse.next();

  const token = readTechCookie(request) ?? request.headers.get("x-tech-session");
  const hubSession = verifyTechSessionToken(token);
  const hasBearer = (request.headers.get("authorization") ?? "")
    .toLowerCase()
    .startsWith("bearer ");

  if (!hubSession && !hasBearer) {
    if (isApi) {
      return NextResponse.json({ error: "Missing staff session" }, { status: 401 });
    }
    const login = request.nextUrl.clone();
    login.pathname = "/technician";
    login.search = "";
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/technician/:path*", "/api/tech/:path*", "/api/admin/staff/:path*"],
};
