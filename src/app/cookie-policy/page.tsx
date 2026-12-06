import { Cookie, Settings2, BarChart3, Lock, Mail } from "lucide-react";
import { PRIVACY_EMAIL } from "@/lib/business-contact";
import { ContactFooter } from "@/components/ContactFooter";

export const metadata = {
  title: "Cookie Policy | MAPmobile",
  description: "Which cookies MAPmobile uses, what they do, and how to manage them.",
};

export default function CookiePolicy() {
  return (
    <div className="min-h-screen py-32 px-4">
      <div className="mx-auto max-w-4xl">
        <div className="text-center mb-16">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-[10px] font-black uppercase tracking-[0.2em] mb-4">
            <Cookie className="h-3 w-3" /> Cookies
          </div>
          <h1 className="text-4xl md:text-6xl font-black uppercase italic mb-6">Cookie Policy</h1>
          <p className="text-foreground/60 font-medium">Last updated: {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</p>
        </div>

        <div className="glass-card p-8 md:p-12 rounded-[2.5rem] border border-white/5 space-y-12">
          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Cookie className="h-6 w-6 text-primary" />
              What Cookies Are
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                Cookies are small files a website stores on your device. We also use similar browser storage, such as
                localStorage, which works the same way for the purposes described here. They let the site remember you
                between pages and between visits.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Lock className="h-6 w-6 text-primary" />
              Essential Cookies
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>These are required for the site to work and cannot be switched off through our site:</p>
              <ul className="list-disc pl-6 space-y-2">
                <li>Authentication: keeps you signed in to your account and your dashboard.</li>
                <li>Cart: remembers the items in your cart between pages.</li>
                <li>Checkout: holds the address and appointment details you entered so you do not retype them.</li>
                <li>Security: protects forms and API requests against cross-site abuse.</li>
              </ul>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Settings2 className="h-6 w-6 text-primary" />
              Preference Cookies
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                These remember choices you make so the site looks and behaves the way you left it: light or dark theme,
                sound on or off, and whether you have dismissed the cookie banner.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <BarChart3 className="h-6 w-6 text-primary" />
              Analytics
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                We use privacy-respecting analytics to understand which pages are used and where checkout is abandoned.
                These records are aggregated; we do not use them to identify you personally, and we do not sell data.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              Third-Party Cookies
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                Some pages load services that set their own cookies, including our payment processor (Stripe) during
                checkout and our sign-in provider when you choose to continue with Google. Their use of cookies is
                governed by their own policies.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              Managing Cookies
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                Every major browser lets you view, block and delete cookies in its settings. Clearing site data also
                clears your saved cart and preferences. Blocking essential cookies will stop sign-in and checkout from
                working.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Mail className="h-6 w-6 text-primary" />
              More Information
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                How we handle personal data more broadly is described in our{" "}
                <a href="/privacy" className="text-primary font-bold hover:underline">privacy policy</a>.
              </p>
            </div>
          </section>
        </div>

        <div className="mt-16 text-center space-y-6">
          <p className="text-foreground/60 font-bold uppercase tracking-widest text-xs italic">Cookie questions?</p>
          <ContactFooter email={PRIVACY_EMAIL} />
        </div>
      </div>
    </div>
  );
}
