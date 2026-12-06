import { ShieldCheck, Wrench, CheckCircle2, XCircle, Mail } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/business-contact";
import { ContactFooter } from "@/components/ContactFooter";

export const metadata = {
  title: "Warranty | MAPmobile",
  description: "How manufacturer warranties and MAPmobile installation workmanship coverage work.",
};

export default function WarrantyPolicy() {
  return (
    <div className="min-h-screen py-32 px-4">
      <div className="mx-auto max-w-4xl">
        <div className="text-center mb-16">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-[10px] font-black uppercase tracking-[0.2em] mb-4">
            <ShieldCheck className="h-3 w-3" /> Coverage
          </div>
          <h1 className="text-4xl md:text-6xl font-black uppercase italic mb-6">Warranty</h1>
          <p className="text-foreground/60 font-medium">Last updated: {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</p>
        </div>

        <div className="glass-card p-8 md:p-12 rounded-[2.5rem] border border-white/5 space-y-12">
          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 text-primary" />
              Equipment Warranties
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                Every product we sell carries its manufacturer's warranty. Coverage length and terms come from the
                manufacturer, and the paperwork is included with your equipment and summarized on your invoice.
              </p>
              <p>
                We are an authorized dealer, so warranty claims on equipment we supplied are handled by us: you bring us
                the failure, we deal with the manufacturer.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Wrench className="h-6 w-6 text-primary" />
              Installation Workmanship
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                Our own work is covered separately from the equipment. If an installation we performed fails because of
                how it was installed, we repair it at no charge. The workmanship period that applies to your job is
                stated on your invoice, and it starts on the installation date.
              </p>
              <p>Workmanship coverage follows the vehicle, not the customer, if the vehicle is sold during the coverage period.</p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <CheckCircle2 className="h-6 w-6 text-primary" />
              What Is Covered
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <ul className="list-disc pl-6 space-y-2">
                <li>Loose, intermittent or failed connections in wiring we ran.</li>
                <li>Mounting or trim we installed coming loose under normal use.</li>
                <li>Equipment failures covered by the manufacturer's warranty.</li>
                <li>Programming and calibration we performed, if it does not hold.</li>
              </ul>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <XCircle className="h-6 w-6 text-primary" />
              What Is Not Covered
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <ul className="list-disc pl-6 space-y-2">
                <li>Damage from collision, water intrusion, rodent damage or tampering.</li>
                <li>Work performed or altered by another shop after our installation.</li>
                <li>Normal wear items such as fuses, batteries and consumables.</li>
                <li>Equipment we did not supply, unless the failure is in wiring we ran for it.</li>
                <li>Cosmetic wear that does not affect operation.</li>
              </ul>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Mail className="h-6 w-6 text-primary" />
              Making a Claim
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>Contact us with your invoice or order number and a short description of the problem. Please include:</p>
              <ul className="list-disc pl-6 space-y-2">
                <li>What the equipment is doing, and when it started.</li>
                <li>Photos or a short video of the issue where possible.</li>
                <li>Whether anything else was installed or serviced since your appointment.</li>
              </ul>
              <p>
                We schedule warranty visits the same way as installs. If the problem is covered, there is no charge for
                the visit or the repair.
              </p>
            </div>
          </section>
        </div>

        <div className="mt-16 text-center space-y-6">
          <p className="text-foreground/60 font-bold uppercase tracking-widest text-xs italic">Warranty question?</p>
          <ContactFooter email={SUPPORT_EMAIL} />
        </div>
      </div>
    </div>
  );
}
