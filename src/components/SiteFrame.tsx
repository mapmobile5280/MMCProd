"use client";

import { usePathname } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { AssistantWidget } from "@/components/AssistantWidget";
import { CookieBanner } from "@/components/CookieBanner";

const TECH_PREFIX = "/technician";
const CONSOLE_PREFIX = "/admin";

/**
 * Storefront chrome (nav, footer, assistant, cookie banner) belongs to customer
 * pages. Technician routes live in the `(tech)` group with their own dark layout
 * and must not inherit any of it — the marketing nav was also the main public
 * pointer into the hub.
 */
export function SiteFrame({
  children,
  assistantEnabled = false,
}: {
  children: React.ReactNode;
  assistantEnabled?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const isTechRoute =
    pathname === TECH_PREFIX || pathname.startsWith(`${TECH_PREFIX}/`);

  // The admin console draws its own dark shell and sidebar, so the storefront
  // nav sat behind the sidebar and its logo was cut in half. The console header
  // already has a "Site view" link back to the shop.
  const isConsoleRoute =
    pathname === CONSOLE_PREFIX || pathname.startsWith(`${CONSOLE_PREFIX}/`);

  if (isConsoleRoute) {
    return <>{children}</>;
  }

  if (isTechRoute) {
    return (
      <div className="dark-surface min-h-screen bg-[#050505] text-white">
        {children}
      </div>
    );
  }

  return (
    <>
      <Navbar />
      <main className="min-h-screen overflow-x-hidden max-w-[100vw] pt-16 xs:pt-[4.5rem] lg:pt-20 xl:pt-[6.5rem]">
        {children}
      </main>
      <Footer />
      {assistantEnabled && <AssistantWidget />}
      <CookieBanner />
    </>
  );
}
