import type { MetadataRoute } from "next";
import { siteOrigin } from "@/lib/site-url";

/**
 * Only the public marketing and policy pages. Booking, dashboard, technician
 * and track pages are personal links: they are noindex and never belong in a
 * sitemap a crawler would store.
 */
const PUBLIC_PATHS: Array<{ path: string; priority: number }> = [
  { path: "/", priority: 1 },
  { path: "/products", priority: 0.9 },
  { path: "/installations", priority: 0.9 },
  { path: "/meet-the-techs", priority: 0.7 },
  { path: "/book", priority: 0.8 },
  { path: "/about", priority: 0.6 },
  { path: "/contact", priority: 0.6 },
  { path: "/warranty", priority: 0.4 },
  { path: "/shipping-policy", priority: 0.4 },
  { path: "/refund-policy", priority: 0.4 },
  { path: "/privacy", priority: 0.3 },
  { path: "/terms", priority: 0.3 },
  { path: "/cookie-policy", priority: 0.3 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = siteOrigin();
  const lastModified = new Date();

  return PUBLIC_PATHS.map(({ path, priority }) => ({
    url: `${origin}${path}`,
    lastModified,
    changeFrequency: path === "/products" ? "daily" : "weekly",
    priority,
  }));
}
