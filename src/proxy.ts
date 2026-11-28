import { NextResponse, type NextRequest } from "next/server";
import { verifyTechSessionToken } from "@/lib/tech-session";
import { readTechCookie } from "@/lib/tech-cookie";
import { decideTechGate } from "@/lib/tech-gate";

/**
 * Network boundary in front of the technician tools.
 *
 * Next.js 16 renamed `middleware` to `proxy`, and a proxy always runs on the
 * Node.js runtime — which is why the HMAC check can live here. OpenNext's
 * Cloudflare adapter needs `nodejs_compat` for this, which the project declares.
 *
 * This is a *coarse* gate: unauthenticated visitors get a redirect or a 401
 * instead of the hub's HTML. Authorization still happens in `requireStaff` on
 * every route, which also checks the revocation counter and roles.
 */
export function proxy(request: NextRequest) {
  const token = readTechCookie(request) ?? request.headers.get("x-tech-session");
  const decision = decideTechGate({
    pathname: request.nextUrl.pathname,
    hasHubSession: Boolean(verifyTechSessionToken(token)),
    hasBearerToken: (request.headers.get("authorization") ?? "")
      .toLowerCase()
      .startsWith("bearer "),
  });

  if (decision.kind === "pass") return NextResponse.next();

  if (decision.kind === "unauthorized") {
    return NextResponse.json({ error: "Missing staff session" }, { status: 401 });
  }

  const login = request.nextUrl.clone();
  login.pathname = decision.to;
  login.search = "";
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/technician/:path*", "/api/tech/:path*", "/api/admin/staff/:path*"],
};
