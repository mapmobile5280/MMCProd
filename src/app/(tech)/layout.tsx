import type { Metadata } from "next";

/**
 * Layout for the technician tools route group.
 *
 * It keeps the hub out of search results and out of the storefront's visual
 * shell; `SiteFrame` already strips the marketing nav and footer for anything
 * under `/technician`.
 */
export const metadata: Metadata = {
  title: "Technician Hub | MAPmobile",
  description: "MAPmobile technician deployment hub.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function TechLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <div className="min-h-screen">{children}</div>;
}
