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
/**
 * Production moved to the Vercel deployment, and the Freebuff-published copy is
 * kept only as a shop window. Setting CANONICAL_SITE_ORIGIN on that copy makes
 * every page request continue on the real site instead. Unset (Vercel, local)
 * means no redirect at all, so this cannot loop.
 *
 * API routes are never redirected: a cross-origin 308 turns a POST into a GET
 * and would break the same-origin checks the payment routes rely on.
 */
function canonicalRedirect(request: NextRequest): NextResponse | null {
  const raw = process.env.CANONICAL_SITE_ORIGIN?.trim();
  if (!raw) return null;

  let origin: URL;
  try {
    origin = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/") || pathname.startsWith("/_next/")) return null;
  if (request.headers.get("host") === origin.host) return null;

  return NextResponse.redirect(new URL(`${pathname}${search}`, origin), 308);
}

/**
 * Dedicated ERP hostnames (pos.*, erp.*) land straight in the console area
 * without the marketing site. ERP_HOSTS overrides the label list, so a real
 * deployment can add its own subdomain without touching code.
 */
function erpHostRewrite(request: NextRequest): NextResponse | null {
  const labels = (process.env.ERP_HOSTS ?? "pos,erp")
    .split(",")
    .map((label) => label.trim().toLowerCase())
    .filter(Boolean);
  if (!labels.length) return null;

  const host = (request.headers.get("host") ?? "").split(":")[0].toLowerCase();
  const label = host.split(".")[0];
  if (!labels.includes(label)) return null;

  const { pathname } = request.nextUrl;
  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/admin/erp") ||
    pathname.startsWith("/login")
  ) {
    return NextResponse.next();
  }

  const rewritten = request.nextUrl.clone();
  rewritten.pathname = `/admin/erp${pathname === "/" ? "" : pathname}`;
  return NextResponse.rewrite(rewritten);
}

export function proxy(request: NextRequest) {
  const erp = erpHostRewrite(request);
  if (erp) return erp;

  const moved = canonicalRedirect(request);
  if (moved) return moved;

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
  // The canonical redirect has to see ordinary pages; the technician matcher
  // below still does the actual gating for the hub and its API.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp|css|js|map|txt)$).*)"],
};
