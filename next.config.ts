import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

// Freebuff previews run the site inside a cross-origin iframe, so the frame
// allowlist names those hosts instead of blocking framing outright.
const FRAME_ANCESTORS = [
  "'self'",
  "https://*.freebuff.page",
  "https://*.freebuff.ai",
  "https://*.freebuff.com",
].join(" ");

const SECURITY_HEADERS = [
  // Enforced today: framing and base/object. The stricter policy below is
  // report-only until its violations are clean, so it cannot break Mapbox,
  // Stripe or Next's inline bootstrapping while we tune it.
  { key: "Content-Security-Policy", value: `frame-ancestors ${FRAME_ANCESTORS}; object-src 'none'; base-uri 'self'` },
  {
    key: "Content-Security-Policy-Report-Only",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
      "style-src 'self' 'unsafe-inline' https:",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data: https:",
      "connect-src 'self' https: wss:",
      "frame-src 'self' https:",
      "form-action 'self'",
      "base-uri 'self'",
      "object-src 'none'",
    ].join("; "),
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(self)" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // Recorded by `next upgrade --agent=security` so later upgrade runs know
    // this app follows the security path.
    agentUpgrade: "security",
  },
  async redirects() {
    return [
      {
        // The per-booking technician page is gone: the hub's job sheet replaced
        // it. Only booking UUIDs match, so /technician/deployments/shop is not
        // swallowed by the dynamic segment.
        source: "/technician/deployments/:bookingId([0-9a-fA-F-]{36})",
        destination: "/technician/deployments",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        // The technician tools are private: no indexing, no shared caches, and
        // no job URLs leaking to third parties through the Referer header.
        source: "/technician/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/api/tech/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
  images: {
    // Catalog photos live on manufacturer and retailer CDNs. The hosted worker's
    // image optimizer answers 404 for them, so the browser loads the URLs direct.
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
      {
        protocol: 'http',
        hostname: '**',
      },
    ],
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  // Dev-only: allow the per-session preview hostname without hardcoding it here.
  allowedDevOrigins: (process.env.ALLOWED_DEV_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
}

// `next dev` has no Worker, so this supplies the D1 binding that better-auth
// needs (see src/lib/auth.ts) from the local Wrangler config.
//
// That Wrangler config is a Freebuff Sites artifact and .vercelignore keeps it
// out of Vercel builds, so only initialise when it is actually present;
// otherwise the call throws a ParseError and fails the whole build.
if (existsSync("./freebuff.wrangler.jsonc")) {
  initOpenNextCloudflareForDev({ configPath: "./freebuff.wrangler.jsonc" });
}

export default nextConfig;
// Orchids restart: 1769509511377
