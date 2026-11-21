"use client";

import React from "react";
import { MapPin, Globe } from "lucide-react";

export default function AreasSection() {
  const primaryAreas = [
    "Denver, Aurora & Lakewood",
    "Arvada, Westminster & Thornton",
    "Centennial, Littleton & Englewood",
    "Highlands Ranch & Castle Rock",
  ];

  return (
    <section className="w-full px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-8">
          <div className="blue-gradient rounded-3xl p-6 sm:p-8 lg:p-10 relative overflow-hidden flex flex-col justify-between border border-white/10 shadow-xl shadow-primary/20">
            <div className="relative z-10">
              <h2 className="text-[10px] sm:text-xs font-black uppercase tracking-[0.25em] text-white/70 mb-2">
                Service Coverage
              </h2>
              <h3 className="text-3xl sm:text-4xl lg:text-5xl font-black uppercase italic text-white leading-[0.95] mb-6">
                Primary Areas
              </h3>
              <ul className="space-y-3">
                {primaryAreas.map((area, index) => (
                  <li key={index} className="flex items-center gap-3 text-white">
                    <MapPin className="h-4 w-4 sm:h-5 sm:w-5 text-white/60 shrink-0" />
                    <span className="font-bold uppercase text-sm sm:text-base tracking-wide leading-snug">
                      {area}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="absolute -right-16 -bottom-16 w-48 h-48 bg-white/5 rounded-full blur-3xl" />
          </div>

          <div className="bg-foreground/[0.03] rounded-3xl p-6 sm:p-8 lg:p-10 relative overflow-hidden flex flex-col justify-between border border-foreground/10 shadow-sm">
            <div className="relative z-10">
              <h2 className="text-[10px] sm:text-xs font-black uppercase tracking-[0.25em] text-primary mb-2">
                Service Coverage
              </h2>
              <h3 className="text-3xl sm:text-4xl lg:text-5xl font-black uppercase italic text-foreground leading-[0.95] mb-6">
                Extended Areas
              </h3>
              <p className="font-bold uppercase text-sm sm:text-base tracking-wide text-foreground/60 leading-relaxed max-w-md">
                We cover the entire Front Range. Outside our primary zone? A
                small travel fee may apply based on distance.
              </p>
            </div>
            <div className="flex items-center gap-3 mt-8">
              <div className="h-px flex-1 bg-primary/20" />
              <Globe className="h-5 w-5 text-primary animate-pulse" />
              <div className="h-px flex-1 bg-primary/20" />
            </div>
            <div className="absolute -right-16 -bottom-16 w-48 h-48 bg-primary/5 rounded-full blur-3xl" />
          </div>
        </div>
      </div>
    </section>
  );
}
