import type { MetadataRoute } from "next";

/**
 * The technician hub and the staff APIs are not public content. They are also
 * `noindex` at the page level, so this is the second line rather than the only
 * one — a crawler that ignores robots.txt still sees the header.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/technician", "/api/tech", "/api/admin"],
      },
    ],
  };
}
