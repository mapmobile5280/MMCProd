"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isConsoleRole } from "@/lib/roles";
import { Button } from "@/components/ui/button";
import { motion } from "framer-motion";
import { Radio, Menu, X, User, ShoppingCart } from "lucide-react";
import { useState, useEffect } from "react";
import Image from "next/image";
import { supabase } from "@/lib/supabase";
import type { Session } from "@supabase/supabase-js";
import { CartDrawer } from "./CartDrawer";
import { ThemeToggle } from "./ThemeToggle";
import { SoundControl } from "./SoundControl";

export function Navbar() {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    /**
     * The profile row is fetched *after* the auth callback returns.
     *
     * supabase-js holds its session lock while it awaits these listeners, so a
     * Supabase query inside the callback waits on that same lock — a deadlock
     * that also stops every later `getUser()` from ever resolving.
     */
    function applySession(session: Session | null) {
      if (!session?.user) {
        setUser(null);
        setLoading(false);
        return;
      }

      const userId = session.user.id;
      setUser(session.user);
      setLoading(false);
      window.setTimeout(async () => {
        const { data: profile } = await supabase
          .from("profiles")
          .select("first_name, last_name, full_name, role")
          .eq("id", userId)
          .single();
        if (!cancelled) setUser((current: { id?: string } | null) => (current?.id === userId ? { ...current, profile } : current));
      }, 0);
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!cancelled) applySession(session);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  // A section stays highlighted on its own sub-pages, so /products/<id> still
  // marks Products as the active tab.
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  const navLinks = [
    { name: "Home", href: "/" },
    { name: "Installations", href: "/installations" },
    { name: "Products", href: "/products" },
    { name: "About", href: "/about" },
    { name: "Contact", href: "/contact" },
  ];

    // Office roles open the admin console; technicians go to their own hub.
    const role = user?.profile?.role;
    if (isConsoleRole(role)) {
      navLinks.push({ name: "Admin", href: "/admin" });
    } else if (role === "technician") {
      navLinks.push({ name: "Tech Hub", href: "/technician" });
    }


  return (
    <nav className="fixed top-0 z-50 w-full border-b border-foreground/10 bg-background/80 backdrop-blur-lg">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between xs:h-[4.5rem] lg:h-20 xl:h-[6.5rem]">
              <Link href="/" className="relative flex shrink-0 items-center gap-2 h-10 w-28 xs:h-12 xs:w-32 md:h-14 md:w-36 lg:h-16 lg:w-44 xl:h-24 xl:w-48">
                <Image 
                  src="https://slelguoygbfzlpylpxfs.supabase.co/storage/v1/render/image/public/project-uploads/b6d040d1-fad3-40b6-acb5-529a409fa8e6/PENUP_20260106_122704-resized-1767728177530.webp?width=400&height=200&resize=contain" 
                  alt="MAPmobile"
                  fill
                  className="object-contain"
                />
              </Link>

          {/* Desktop Links */}
          <div className="hidden lg:block">
            <div className="ml-4 flex items-baseline space-x-4 xl:space-x-2 3xl:space-x-4">
              {navLinks.map((link) => {
                const active = isActive(link.href);
                return (
                  <Link
                    key={link.name}
                    href={link.href}
                    aria-current={active ? "page" : undefined}
                    className={`relative text-xs font-bold uppercase tracking-wider whitespace-nowrap transition-colors hover:text-[#49c5d0] ${
                      active
                        ? "text-[#49c5d0] after:absolute after:-bottom-2 after:left-0 after:h-[2px] after:w-full after:rounded-full after:bg-[#49c5d0]"
                        : "text-foreground/70"
                    }`}
                  >
                  {link.name}
                </Link>
                );
              })}
            </div>
          </div>

<div className="flex items-center gap-2 xl:gap-3">
                  <div className="flex items-center gap-2 group">
                    <SoundControl />
                    <ThemeToggle />
                  </div>
                  <CartDrawer />
                  <div className="hidden lg:flex items-center gap-4">
                    {!loading && (
                      user ? (
                        <>
                          {/* The Login button stays on the nav even when someone
                              is signed in, so a shared counter browser can switch
                              accounts without hunting for the page. */}
                          <Button asChild variant="ghost" size="sm" className="font-bold text-foreground/60 hover:text-primary">
                            <Link href="/login">Login</Link>
                          </Button>
                          <Button asChild variant="ghost" className="rounded-2xl border border-foreground/10 bg-foreground/5 hover:bg-foreground/10 h-10 px-4 gap-3 group">
                            <Link href="/dashboard" title="Go to Dashboard">
                              <div className="flex items-center gap-2">
                                <div className="flex h-7 w-7 items-center justify-center rounded-lg blue-gradient text-[10px] font-black uppercase italic text-white shadow-lg shadow-primary/20 transition-transform group-hover:scale-110">
                                  {user.profile?.first_name?.[0] || user.profile?.full_name?.[0] || user.email?.[0] || <User className="h-4 w-4" />}
                                </div>
                                <span className="max-w-[6.5rem] truncate text-[10px] font-black uppercase tracking-widest text-foreground/70 group-hover:text-primary transition-colors">
                                  {user.profile?.first_name || user.profile?.full_name || 'My Account'}
                                </span>
                              </div>
                            </Link>
                          </Button>
                        </>
                      ) : (
                        <Button asChild variant="ghost" size="sm" className="font-bold">
                          <Link href="/login">Login</Link>
                        </Button>
                      )
                    )}
                    <Button asChild size="sm" className="blue-gradient text-white border-none font-bold px-4">
                      <Link href="/book">Book Now</Link>
                    </Button>
                  </div>


            {/* Mobile menu button */}
            <div className="lg:hidden">
              <Button variant="ghost" size="icon" onClick={() => setIsOpen(!isOpen)} aria-label="Toggle navigation">
                {isOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Links */}
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
                            className="max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-b border-foreground/10 bg-background px-2 pb-3 pt-2 sm:px-3 lg:hidden xs:max-h-[calc(100dvh-4.5rem)]"
        >
            {navLinks.map((link) => {
              const active = isActive(link.href);
              return (
              <Link
                key={link.name}
                href={link.href}
                onClick={() => setIsOpen(false)}
                aria-current={active ? "page" : undefined}
                className={`block rounded-md px-3 py-2 text-base font-bold uppercase tracking-widest transition-colors ${
                  active
                    ? "bg-foreground/5 text-[#49c5d0] shadow-[inset_2px_0_0_#49c5d0]"
                    : "text-foreground/70"
                } hover:bg-foreground/5 hover:text-[#49c5d0]`}
              >
                {link.name}
              </Link>
              );
            })}
                  <div className="mt-4 flex flex-col gap-2 px-3">
                    <div className="flex items-center justify-center p-3 rounded-xl bg-white/5 border border-white/10 mb-2">
                      <ThemeToggle />
                    </div>

                  {!loading && (
                    user ? (
                      <>
                        <Button asChild variant="outline" className="w-full font-bold gap-2">
                          <Link href="/dashboard" onClick={() => setIsOpen(false)}>
                            <User className="h-4 w-4 text-primary" />
                            {user.profile?.first_name || user.profile?.full_name || 'My Account'}
                          </Link>
                        </Button>
                        <Button asChild variant="ghost" className="w-full font-bold text-foreground/60">
                          <Link href="/login" onClick={() => setIsOpen(false)}>Login</Link>
                        </Button>
                      </>
                    ) : (
                      <Button asChild variant="outline" className="w-full font-bold">
                        <Link href="/login" onClick={() => setIsOpen(false)}>Login</Link>
                      </Button>
                    )
                  )}
                  <Button asChild className="w-full blue-gradient text-white border-none font-bold">
                    <Link href="/book" onClick={() => setIsOpen(false)}>Book Now</Link>
                  </Button>
                </div>

        </motion.div>
      )}
    </nav>
  );
}
