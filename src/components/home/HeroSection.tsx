"use client";

import React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { motion } from "framer-motion";
import { MapPin, ChevronDown, CheckCircle2 } from "lucide-react";
import Image from "next/image";

export default function HeroSection() {
  return (
    <section className="relative flex min-h-[78vh] items-center justify-center overflow-hidden px-4 py-12 xs:py-14 md:min-h-[86vh] md:py-16 3xl:py-24">
      <div className="absolute inset-0 z-0 bg-background">
        <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-transparent opacity-60" />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-6xl px-2 text-center xs:px-4 3xl:max-w-7xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-6 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-2 text-[9px] font-black uppercase tracking-[0.12em] text-primary xs:text-[10px] xs:tracking-[0.2em] sm:tracking-[0.25em] md:mb-8 md:px-4 md:text-xs md:tracking-[0.3em]"
        >
          <MapPin className="h-3 w-3" /> Denver Metro&apos;s #1 Mobile Installer
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.8, ease: "easeOut" }}
          className="relative mx-auto mb-5 aspect-[2/1] w-full max-w-sm xs:max-w-md sm:max-w-xl md:mb-6 md:max-w-3xl 3xl:max-w-4xl"
        >
            <Image
              src="https://slelguoygbfzlpylpxfs.supabase.co/storage/v1/render/image/public/project-uploads/b6d040d1-fad3-40b6-acb5-529a409fa8e6/PENUP_20260106_122704-resized-1767728177530.webp?width=1200&height=600&resize=contain"
              alt="MAPmobile Logo"
              fill
              className="object-contain"
              priority
              sizes="(max-width: 768px) 100vw, (max-width: 1200px) 80vw, 1200px"
            />
        </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mt-6 md:mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row"
          >
            <Button asChild size="lg" className="blue-gradient h-12 md:h-14 px-7 md:px-9 text-sm md:text-base font-black uppercase tracking-widest text-black shadow-xl shadow-primary/30 rounded-xl group w-full sm:w-auto">
              <Link href="/book" className="flex items-center justify-center gap-3">
                Get Free Quote
                <ChevronDown className="h-5 w-5 group-hover:translate-y-1 transition-transform" />
              </Link>
            </Button>
              <Button asChild variant="outline" size="lg" className="h-12 md:h-14 border-foreground/10 bg-foreground/5 px-7 md:px-9 text-sm md:text-base font-black uppercase tracking-widest text-foreground backdrop-blur-sm rounded-xl hover:bg-foreground/10 w-full sm:w-auto">
                <Link href="/installations">Install Packages</Link>
              </Button>
          </motion.div>

        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.4 }}
          className="mt-10 grid grid-cols-2 gap-4 xs:gap-5 sm:grid-cols-3 md:mt-14 md:grid-cols-5 md:gap-6 3xl:gap-10"
        >
          {[
            "Price Match Guarantee",
            "Licensed & Insured",
            "Denver Local Shop",
            "Family Owned",
            "100+ 5-Star Reviews"
          ].map((badge) => (
            <div key={badge} className="flex flex-col items-center gap-2">
              <CheckCircle2 className="h-4 w-4 md:h-5 md:w-5 text-primary" />
              <span className="text-[9px] md:text-[10px] font-black uppercase tracking-widest text-foreground/50 text-center">{badge}</span>
            </div>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
