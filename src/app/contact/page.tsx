"use client";

import { motion } from "framer-motion";
import { Mail, Phone, MapPin, Send, Radio, HelpCircle, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { useState } from "react";
import { BUSINESS_ADDRESS_LINE, BUSINESS_PHONE_DISPLAY, BUSINESS_PHONE_TEL } from "@/lib/business-contact";

export default function ContactPage() {
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [form, setForm] = useState({
    name: "",
    email: "",
    vehicle: "",
    message: "",
    website: "",
  });
  const [sending, setSending] = useState(false);

  const updateField = (field: keyof typeof form) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => setForm((current) => ({ ...current, [field]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        toast.error(data.error || "We could not send your message. Call or text us instead.");
        return;
      }

      toast.success("Message received. We will get back to you soon.");
      setForm({ name: "", email: "", vehicle: "", message: "", website: "" });
    } catch {
      toast.error("We could not send your message. Call or text us instead.");
    } finally {
      setSending(false);
    }
  };

    const faqs = [
      {
        q: "Do you really come to me in Denver?",
        a: "Absolutely! We cover the entire Denver Metro area, including Aurora, Lakewood, Arvada, and more. We bring all our tools and equipment to your home, office, marina, or any location that's convenient for you."
      },
      {
        q: "How long does installation take?",
        a: "Most installations are completed in 2-4 hours depending on the complexity. We'll give you an accurate time estimate with your quote."
      },
      {
        q: "What if I find a lower price in the Front Range?",
        a: "Bring us the quote! We'll match or beat any legitimate competitor's price in the Denver Metro area. We're committed to being the best value in Colorado."
      },
      {
        q: "Are you licensed and insured?",
        a: "We are a local Denver Metro business. Ask us for our current license and insurance details before you book, and we will send them to you."
      },
      {
        q: "Can you install on boats at local marinas?",
        a: "Yes! We specialize in marine electronics installation and can meet you at Cherry Creek, Chatfield, or any other local marina."
      }
    ];

    return (
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="text-center">
          <h1 className="text-sm font-bold uppercase tracking-widest text-primary">Contact MAPmobile</h1>
          <h2 className="mt-2 text-4xl font-black tracking-tight sm:text-5xl uppercase text-primary">GET A FREE QUOTE</h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-foreground/60">
            Ready to upgrade your vehicle or boat in the Denver Metro? Reach out for a price match guaranteed quote. We come directly to you.
          </p>
        </div>

      <div className="mt-16 grid grid-cols-1 gap-12 lg:grid-cols-2">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-card p-6 sm:p-10 rounded-3xl border border-foreground/10"
        >
          <form onSubmit={handleSubmit} className="space-y-6">
            <input
              type="text"
              name="website"
              value={form.website}
              onChange={updateField("website")}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="hidden"
            />
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="contact-name" className="text-sm font-black uppercase tracking-widest text-primary/70">Full Name</label>
                <Input
                  id="contact-name"
                  name="name"
                  value={form.name}
                  onChange={updateField("name")}
                  placeholder="John Doe"
                  maxLength={120}
                  className="bg-white/5 border-white/10 h-12"
                  required
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="contact-email" className="text-sm font-black uppercase tracking-widest text-primary/70">Email Address</label>
                <Input
                  id="contact-email"
                  name="email"
                  type="email"
                  value={form.email}
                  onChange={updateField("email")}
                  placeholder="john@example.com"
                  maxLength={254}
                  className="bg-white/5 border-white/10 h-12"
                  required
                />
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="contact-vehicle" className="text-sm font-black uppercase tracking-widest text-primary/70">Vehicle / Boat Info</label>
              <Input
                id="contact-vehicle"
                name="vehicle"
                value={form.vehicle}
                onChange={updateField("vehicle")}
                placeholder="2022 Ford F-150 / Grady-White 25"
                maxLength={200}
                className="bg-white/5 border-white/10 h-12"
              />
            </div>
            <div className="space-y-2">
              <label htmlFor="contact-message" className="text-sm font-black uppercase tracking-widest text-primary/70">Message / Service Needs</label>
              <Textarea
                id="contact-message"
                name="message"
                value={form.message}
                onChange={updateField("message")}
                placeholder="Tell us about the audio, security, or marine upgrade you're looking for..."
                maxLength={5000}
                className="bg-white/5 border-white/10 min-h-[150px]"
                required
              />
            </div>
            <Button
              type="submit"
              disabled={sending}
              className="w-full blue-gradient text-white border-none h-14 text-lg font-black uppercase tracking-widest gap-2 shadow-xl shadow-primary/20"
            >
              <Send className="h-5 w-5" />
              {sending ? "Sending..." : "Request Quote"}
            </Button>
          </form>
        </motion.div>

        <div className="space-y-12">
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            className="flex flex-col justify-center space-y-8"
          >
            <div className="flex items-start gap-4 sm:gap-6">
              <div className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <Phone className="h-5 w-5 sm:h-6 sm:w-6" />
              </div>
              <div className="min-w-0">
                <h4 className="text-lg sm:text-xl font-black uppercase tracking-tight">Call / Text Us</h4>
                <p className="mt-1 text-foreground/60">Mon-Sat: 9am - 6pm</p>
                <a href={BUSINESS_PHONE_TEL} className="mt-2 inline-block text-xl sm:text-2xl font-black text-primary hover:underline">{BUSINESS_PHONE_DISPLAY}</a>
              </div>
            </div>

            <div className="flex items-start gap-4 sm:gap-6">
              <div className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <MapPin className="h-5 w-5 sm:h-6 sm:w-6" />
              </div>
                <div className="min-w-0">
                  <h4 className="text-lg sm:text-xl font-black uppercase tracking-tight">Service Area</h4>
                  <p className="mt-1 text-foreground/60">We come to your home, office, or marina</p>
                  <p className="mt-2 text-lg sm:text-xl font-black text-primary">{BUSINESS_ADDRESS_LINE}</p>
                  <p className="mt-1 text-foreground/60">Denver Metro Area</p>
                </div>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="space-y-4"
          >
            <h3 className="flex items-center gap-2 text-xl font-black uppercase tracking-tight">
              <HelpCircle className="h-5 w-5 text-primary" />
              Frequently Asked Questions
            </h3>
            <div className="space-y-3">
              {faqs.map((faq, i) => (
                <div key={i} className="glass-card rounded-xl border border-foreground/10 overflow-hidden">
                  <button
                    onClick={() => setOpenFaq(openFaq === i ? null : i)}
                    className="flex w-full items-center justify-between p-4 text-left font-bold"
                  >
                    <span>{faq.q}</span>
                    <ChevronDown className={`h-4 w-4 transition-transform ${openFaq === i ? "rotate-180" : ""}`} />
                  </button>
                  {openFaq === i && (
                    <div className="p-4 pt-0 text-sm text-foreground/60 leading-relaxed border-t border-foreground/10">
                      {faq.a}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
