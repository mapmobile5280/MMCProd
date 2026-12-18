"use client";

import React, { useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export default function NewsletterSection() {
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [sending, setSending] = useState(false);

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || sending) return;
    setSending(true);

    try {
      const response = await fetch("/api/newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, website }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        toast.error(data.error || "We could not save your email. Please try again.");
        return;
      }

      toast.success("Thanks for subscribing! We'll keep you updated on Denver Metro specials.");
      setEmail("");
      setWebsite("");
    } catch {
      toast.error("We could not save your email. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="w-full px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="relative overflow-hidden rounded-2xl md:rounded-[3rem] border border-white/10">
          <div className="absolute inset-0 z-0 bg-gradient-to-br from-primary/20 via-background to-background" />
          <div className="absolute -top-24 -right-24 z-0 h-72 w-72 rounded-full bg-primary/20 blur-3xl" />

          <div className="relative z-10 p-6 sm:p-8 md:p-10 lg:p-14 flex flex-col lg:flex-row items-center gap-8 md:gap-10 text-center lg:text-left">
            <div className="flex-1 space-y-4 md:space-y-6">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-[9px] md:text-[10px] font-black uppercase tracking-[0.2em]">
                <Mail className="h-3 w-3" /> Denver Insider
              </div>
              <h3 className="text-2xl sm:text-3xl md:text-4xl lg:text-5xl font-black uppercase italic leading-tight">Stay Ahead <br />Of The Curve</h3>
              <p className="text-sm sm:text-base md:text-xl text-foreground/60 font-medium max-w-xl mx-auto lg:mx-0">
                Get exclusive Denver Metro deals, pro tech tips, and be the first to know about our new mobile installation services.
              </p>
            </div>
            <form onSubmit={handleSubscribe} className="flex-1 w-full max-w-md">
              <div className="glass-card p-2 rounded-xl md:rounded-2xl flex flex-col sm:flex-row gap-2 border-white/10 shadow-2xl">
                <input
                  type="text"
                  name="website"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="hidden"
                />
                <input
                  type="email"
                  name="email"
                  placeholder="Your email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  maxLength={254}
                  className="flex-1 h-10 md:h-12 px-4 rounded-lg md:rounded-xl bg-transparent border-none focus:ring-0 outline-none font-bold text-xs md:text-sm"
                />
                <Button
                  type="submit"
                  size="lg"
                  disabled={sending}
                  className="blue-gradient h-10 md:h-12 px-4 md:px-8 rounded-lg md:rounded-xl font-black uppercase tracking-widest text-[10px] md:text-xs"
                >
                  {sending ? "Saving..." : "Subscribe"}
                </Button>
              </div>
              <p className="mt-3 md:mt-4 text-[9px] md:text-[10px] text-foreground/40 font-bold uppercase tracking-widest">
                No spam. Just Denver automotive & marine excellence.
              </p>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
