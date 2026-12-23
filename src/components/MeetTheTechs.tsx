"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  MapPin,
  ShieldCheck,
  Sparkles,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { TECHNICIANS, type TechnicianProfile } from "@/data/technicians";

const STANDARDS = [
  {
    icon: ShieldCheck,
    title: "Protect first",
    text: "Seat covers, fender guards and careful trim removal on every vehicle.",
  },
  {
    icon: CheckCircle2,
    title: "Test before we leave",
    text: "We check every system and show you how it works before we pack up.",
  },
  {
    icon: Wrench,
    title: "One crew, start to finish",
    text: "The tech who starts your install stays with it through the final check.",
  },
  {
    icon: Clock,
    title: "Backed for 12 months",
    text: "Installation labor is covered by our 12-month labor warranty.",
  },
];

const HERO_POINTS = [
  {
    icon: MapPin,
    title: "Denver Metro mobile crew",
    text: "We come to your home, office or dock.",
  },
  {
    icon: Sparkles,
    title: "You know who is coming",
    text: "Your tech's name and vehicle appear on your tracking link.",
  },
  {
    icon: ShieldCheck,
    title: "12-month labor warranty",
    text: "Our installation work is guaranteed for a year.",
  },
];

const COMING_SOON_SLOTS = [0, 1, 2];

function getDayPhase(): "day" | "night" {
  const hour = new Date().getHours();
  return hour >= 6 && hour < 19 ? "day" : "night";
}

export function MeetTheTechs() {
  const [selected, setSelected] = useState<TechnicianProfile | null>(null);
  const [phase, setPhase] = useState<"day" | "night">("day");

  useEffect(() => {
    const update = () => setPhase(getDayPhase());
    update();
    const timer = window.setInterval(update, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const hasProfiles = TECHNICIANS.length > 0;
  const portraitBg = phase === "day" ? "bg-white" : "bg-black";
  const phaseLabel = phase === "day" ? "Day backdrop" : "Night backdrop";

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
      <section className="relative overflow-hidden rounded-[2.25rem] border border-white/10 bg-[#06161d] p-7 text-white shadow-2xl shadow-primary/10 sm:p-10 lg:p-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(to_right,#50ceeb_1px,transparent_1px),linear-gradient(to_bottom,#50ceeb_1px,transparent_1px)] [background-size:56px_56px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-[#50ceeb]/20 blur-[110px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 left-1/4 h-80 w-80 rounded-full bg-[#008ba3]/25 blur-[110px]"
        />

        <div className="relative grid items-center gap-10 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-[#50ceeb]/30 bg-[#50ceeb]/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.28em] text-[#7ee3f5]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#50ceeb]" />
              Meet the Techs
            </p>
            <h1 className="mt-5 text-4xl font-black uppercase italic leading-[0.95] tracking-tighter text-white sm:text-5xl lg:text-6xl">
              The people behind <span className="text-[#7ee3f5]">your install</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-white/70 sm:text-lg">
              Every MAPmobile install is done by a trained mobile electronics technician. We
              are adding their photos and stories here soon.
            </p>
            <div className="mt-7 flex flex-wrap gap-2">
              {["Car Audio", "Remote Start", "Security", "Marine", "Cameras"].map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[10px] font-black uppercase tracking-widest text-white/80"
                >
                  {tag}
                </span>
              ))}
            </div>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Button
                asChild
                size="lg"
                className="blue-gradient h-13 rounded-2xl px-7 text-sm font-black uppercase tracking-widest text-white shadow-xl shadow-primary/25"
              >
                <Link href="/book">Book an installation</Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className="h-13 rounded-2xl border-white/20 bg-white/[0.06] px-7 text-sm font-black uppercase tracking-widest text-white hover:bg-white/[0.12] hover:text-white"
              >
                <Link href="/installations">See install packages</Link>
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            {HERO_POINTS.map((point) => (
              <div
                key={point.title}
                className="flex items-start gap-4 rounded-2xl border border-white/10 bg-white/[0.05] p-4 backdrop-blur-sm"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#50ceeb]/25 bg-[#50ceeb]/15 text-[#7ee3f5]">
                  <point.icon className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-black uppercase tracking-tight text-white">
                    {point.title}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-white/60">{point.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mt-14 sm:mt-20">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.32em] text-primary">
              Your mobile crew
            </p>
            <h2 className="mt-2 text-3xl font-black uppercase italic tracking-tighter sm:text-4xl">
              Meet your <span className="text-primary">techs</span>
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-foreground/60 md:text-right">
            Real technician names, photos and stories are coming soon. Each profile will open
            in a short about window.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {hasProfiles
            ? TECHNICIANS.map((tech) => (
            <article
              key={tech.slug}
              className="glass-card group flex flex-col overflow-hidden rounded-[2rem] border border-foreground/10 transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-2xl hover:shadow-primary/10"
            >
              <div
                className={`relative aspect-[4/5] overflow-hidden border-b border-foreground/10 ${portraitBg}`}
                aria-label={phaseLabel}
              >
                <Image
                  src={tech.photo}
                  alt={tech.photoAlt}
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                  loading="lazy"
                  className="object-contain object-bottom transition-transform duration-700 group-hover:scale-105"
                />
                <span className="absolute left-4 top-4 rounded-full border border-foreground/15 bg-background/80 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-foreground backdrop-blur-md">
                  {tech.experience} experience
                </span>
              </div>

              <div className="flex flex-1 flex-col p-5 sm:p-6">
                <p className="text-[10px] font-black uppercase tracking-[0.24em] text-primary">
                  {tech.role}
                </p>
                <h3 className="mt-1 text-2xl font-black uppercase italic leading-none tracking-tighter">
                  {tech.name}
                </h3>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {tech.specialties.map((specialty) => (
                    <span
                      key={specialty}
                      className="rounded-full border border-foreground/10 bg-foreground/[0.04] px-2.5 py-1 text-[9px] font-black uppercase tracking-wider text-foreground/65"
                    >
                      {specialty}
                    </span>
                  ))}
                </div>
                <p className="mt-3 text-sm leading-relaxed text-foreground/60">{tech.teaser}</p>
                <button
                  type="button"
                  onClick={() => setSelected(tech)}
                  aria-label={`About ${tech.name}`}
                  className="mt-5 flex w-full items-center justify-between gap-3 rounded-2xl border border-foreground/10 bg-foreground/[0.03] px-4 py-3 text-left transition-colors hover:border-primary/40 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="text-xs font-black uppercase tracking-widest">
                    About {tech.firstName}
                  </span>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform group-hover:rotate-45">
                    <ArrowUpRight className="h-4 w-4" />
                  </span>
                </button>
              </div>
            </article>
            ))
            : COMING_SOON_SLOTS.map((slot) => (
                <article
                  key={slot}
                  className="glass-card flex flex-col overflow-hidden rounded-[2rem] border border-foreground/10"
                >
                  <div
                    className={`relative flex aspect-[4/5] flex-col items-center justify-center gap-4 overflow-hidden border-b border-foreground/10 ${portraitBg} ${
                      phase === "day" ? "text-black" : "text-white"
                    }`}
                    aria-label={phaseLabel}
                  >
                    <span className="flex h-24 w-24 items-center justify-center rounded-full border border-current/20 bg-current/[0.06]">
                      <UserRound className="h-11 w-11 opacity-70" aria-hidden="true" />
                    </span>
                    <p className="text-[10px] font-black uppercase tracking-[0.3em] opacity-60">
                      Coming soon
                    </p>
                  </div>
                  <div className="flex flex-1 flex-col p-5 sm:p-6">
                    <p className="text-[10px] font-black uppercase tracking-[0.24em] text-primary">
                      MAPmobile Technician
                    </p>
                    <h3 className="mt-1 text-2xl font-black uppercase italic leading-none tracking-tighter">
                      Profile coming soon
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-foreground/60">
                      We will add this tech&apos;s name, photo and story here when the real
                      staff details are ready.
                    </p>
                  </div>
                </article>
              ))}
        </div>
      </section>

      <section className="mt-16 rounded-[2rem] border border-foreground/10 bg-foreground/[0.03] p-7 sm:mt-24 sm:p-10">
        <div className="max-w-2xl">
          <p className="text-xs font-black uppercase tracking-[0.32em] text-primary">
            Our standard
          </p>
          <h2 className="mt-2 text-3xl font-black uppercase italic tracking-tighter sm:text-4xl">
            What every <span className="text-primary">MAPmobile</span> tech brings
          </h2>
        </div>
        <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {STANDARDS.map((item) => (
            <div key={item.title} className="flex flex-col gap-3">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10 text-primary">
                <item.icon className="h-6 w-6" />
              </div>
              <h3 className="text-base font-black uppercase italic tracking-tight">
                {item.title}
              </h3>
              <p className="text-sm leading-relaxed text-foreground/60">{item.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-16 overflow-hidden rounded-[2rem] blue-gradient p-8 text-center text-white shadow-2xl shadow-primary/20 sm:mt-24 sm:p-12">
        <h2 className="text-3xl font-black uppercase italic tracking-tighter text-white sm:text-4xl">
          Ready for your upgrade?
        </h2>
        <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-white/80 sm:text-lg">
          Pick an install package or tell us what you want. We confirm your tech and arrival
          details before the visit.
        </p>
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Button
            asChild
            size="lg"
            className="h-13 rounded-2xl bg-white px-8 text-sm font-black uppercase tracking-widest text-[#06161d] hover:bg-white/90"
          >
            <Link href="/book">Book now</Link>
          </Button>
          <Button
            asChild
            variant="outline"
            size="lg"
            className="h-13 rounded-2xl border-white/40 bg-white/10 px-8 text-sm font-black uppercase tracking-widest text-white hover:bg-white/20 hover:text-white"
          >
            <Link href="/contact">Contact us</Link>
          </Button>
        </div>
      </section>

      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent
          showCloseButton={false}
          overlayClassName="z-[9998] bg-black/70 backdrop-blur-sm"
          className="dark-surface z-[9999] max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-4xl gap-0 overflow-hidden rounded-[2rem] border-white/[0.12] bg-[#06161d] p-0 text-white sm:max-w-4xl"
        >
          {selected ? (
            <div className="relative grid max-h-[92dvh] overflow-y-auto md:grid-cols-[0.82fr_1.18fr]">
              <DialogClose asChild>
                <button
                  type="button"
                  aria-label="Close profile"
                  className="absolute right-3 top-3 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-md transition-colors hover:border-[#50ceeb]/60 hover:text-[#7ee3f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#50ceeb]"
                >
                  <X className="h-4 w-4" />
                </button>
              </DialogClose>

              <div
                className={`relative min-h-[260px] overflow-hidden sm:min-h-[340px] md:min-h-full ${portraitBg}`}
                aria-label={phaseLabel}
              >
                <Image
                  src={selected.photo}
                  alt={selected.photoAlt}
                  fill
                  sizes="(max-width: 768px) 100vw, 360px"
                  className="object-contain object-bottom"
                />
              </div>

              <div className="p-6 sm:p-8 md:pl-7">
                <p className="text-[10px] font-black uppercase tracking-[0.28em] text-[#7ee3f5]">
                  {selected.role}
                </p>
                <DialogTitle className="mt-2 text-3xl font-black uppercase italic leading-none tracking-tighter text-white sm:text-4xl">
                  {selected.name}
                </DialogTitle>
                <DialogDescription className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold uppercase tracking-widest text-white/55">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#7ee3f5]" />
                    {selected.location}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-[#7ee3f5]" />
                    {selected.experience} experience
                  </span>
                </DialogDescription>

                <div className="mt-4 flex flex-wrap gap-1.5">
                  {selected.specialties.map((specialty) => (
                    <span
                      key={specialty}
                      className="rounded-full border border-[#50ceeb]/25 bg-[#50ceeb]/10 px-2.5 py-1 text-[9px] font-black uppercase tracking-wider text-[#8be8f7]"
                    >
                      {specialty}
                    </span>
                  ))}
                </div>

                <div className="mt-5 space-y-3 text-sm leading-relaxed text-white/72">
                  {selected.bio.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </div>

                <div className="mt-6 rounded-2xl border border-white/[0.12] bg-white/[0.05] p-4">
                  <p className="text-[9px] font-black uppercase tracking-[0.24em] text-[#7ee3f5]">
                    Training &amp; focus
                  </p>
                  <ul className="mt-3 space-y-2">
                    {selected.training.map((item) => (
                      <li key={item} className="flex items-start gap-2 text-sm text-white/80">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#7ee3f5]" />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-white/[0.12] bg-white/[0.05] p-4">
                    <p className="text-[9px] font-black uppercase tracking-[0.24em] text-[#7ee3f5]">
                      Favorite part of the job
                    </p>
                    <p className="mt-2 text-sm leading-relaxed text-white/75">
                      {selected.favoritePart}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.12] bg-white/[0.05] p-4">
                    <p className="text-[9px] font-black uppercase tracking-[0.24em] text-[#7ee3f5]">
                      Off the clock
                    </p>
                    <p className="mt-2 text-sm leading-relaxed text-white/75">
                      {selected.offClock}
                    </p>
                  </div>
                </div>

                <div className="mt-4 rounded-2xl border border-[#50ceeb]/25 bg-[#50ceeb]/[0.08] p-4">
                  <p className="text-[9px] font-black uppercase tracking-[0.24em] text-[#7ee3f5]">
                    Go-to setup
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-white/80">
                    {selected.goToSetup}
                  </p>
                </div>

                <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                  <Button
                    asChild
                    className="blue-gradient h-12 flex-1 rounded-2xl text-xs font-black uppercase tracking-widest text-white"
                    onClick={() => setSelected(null)}
                  >
                    <Link href="/book">Book with the crew</Link>
                  </Button>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-12 rounded-2xl border-white/20 bg-white/[0.05] px-6 text-xs font-black uppercase tracking-widest text-white hover:bg-white/[0.12] hover:text-white"
                    >
                      Close
                    </Button>
                  </DialogClose>
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
