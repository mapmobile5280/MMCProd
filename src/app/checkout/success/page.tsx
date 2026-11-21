"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle,
  CreditCard,
  Mail,
  Package,
  ShoppingBag,
  User,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import {
  BUSINESS_ADDRESS_LINE,
  BUSINESS_PHONE_DISPLAY,
  BUSINESS_PHONE_TEL,
  SUPPORT_EMAIL,
} from "@/lib/business-contact";

const NEXT_STEPS = [
  {
    icon: Mail,
    title: "Receipt in your inbox",
    copy: "A Stripe receipt lands within a minute, with the amount paid and plan chosen.",
  },
  {
    icon: Wrench,
    title: "We lock in your install",
    copy: "Your appointment, vehicle and location are with the dispatch team now.",
  },
  {
    icon: Package,
    title: "Track it from your account",
    copy: "Every job, balance and saved card lives in your account, not in an email thread.",
  },
];

export default function CheckoutSuccessPage() {
  const [signedIn, setSignedIn] = useState(false);
  const [seconds, setSeconds] = useState(6);
  const [forwarding, setForwarding] = useState(false);

  useEffect(() => {
    let cancelled = false;

    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (cancelled) return;
        setSignedIn(Boolean(data.user));
        setForwarding(Boolean(data.user));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!forwarding) return;
    if (seconds <= 0) {
      window.location.assign("/dashboard/jobs");
      return;
    }
    const timer = setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [forwarding, seconds]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="text-center"
      >
        <motion.div
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.1, type: "spring", stiffness: 200 }}
          className="mx-auto mb-7 flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 shadow-2xl shadow-emerald-500/30"
        >
          <CheckCircle className="h-12 w-12 text-white" />
        </motion.div>

        <p className="text-[10px] font-black uppercase tracking-[0.4em] text-primary">
          Payment received
        </p>
        <h1 className="mt-3 text-4xl font-black uppercase italic tracking-tighter sm:text-5xl">
          You&apos;re booked.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-foreground/60">
          Your payment cleared and the job is on our board. From here everything lives in your
          account: the schedule, the balance still open, and the cards you can pay it with.
        </p>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15 }}
        className="mt-10 grid gap-3 sm:grid-cols-3"
      >
        {NEXT_STEPS.map((step, index) => (
          <div
            key={step.title}
            className="glass-card rounded-2xl border border-white/10 p-5"
          >
            <div className="mb-3 flex items-center justify-between">
              <step.icon className="h-5 w-5 text-primary" />
              <span className="text-[10px] font-black text-foreground/25">
                0{index + 1}
              </span>
            </div>
            <p className="text-sm font-black uppercase tracking-tight">{step.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-foreground/50">{step.copy}</p>
          </div>
        ))}
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.25 }}
        className="mt-8 space-y-3"
      >
        <Button asChild className="blue-gradient h-14 w-full rounded-2xl text-sm font-black uppercase tracking-widest text-white shadow-xl shadow-primary/20">
          <Link href="/dashboard/jobs">
            <User className="mr-2 h-4 w-4" /> Open my jobs
            <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>

        <div className="grid gap-3 sm:grid-cols-2">
          <Button
            asChild
            variant="outline"
            className="h-12 rounded-2xl border-white/10 bg-white/[0.03] text-[10px] font-black uppercase tracking-widest"
          >
            <Link href="/dashboard/payment-methods">
              <CreditCard className="mr-2 h-4 w-4" /> Payment methods
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className="h-12 rounded-2xl border-white/10 bg-white/[0.03] text-[10px] font-black uppercase tracking-widest"
          >
            <Link href="/products">
              <ShoppingBag className="mr-2 h-4 w-4" /> Keep shopping
            </Link>
          </Button>
        </div>
      </motion.div>

      {signedIn && forwarding && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[10px] font-black uppercase tracking-widest text-foreground/50">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
          Opening your jobs in {seconds}s
          <button
            type="button"
            onClick={() => setForwarding(false)}
            className="rounded-full border border-white/15 px-3 py-1 text-[9px] text-foreground/60 hover:border-white/30 hover:text-foreground"
          >
            Stay here
          </button>
        </div>
      )}

      <p className="mt-10 text-center text-[10px] font-bold uppercase leading-relaxed tracking-widest text-foreground/40">
        Questions?{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-primary">
          {SUPPORT_EMAIL}
        </a>{" "}
        or{" "}
        <a href={BUSINESS_PHONE_TEL} className="hover:text-primary">
          {BUSINESS_PHONE_DISPLAY}
        </a>
        <br />
        {BUSINESS_ADDRESS_LINE}
      </p>
    </div>
  );
}
