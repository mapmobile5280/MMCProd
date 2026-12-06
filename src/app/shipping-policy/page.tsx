import { Truck, MapPin, PackageCheck, AlertCircle, Clock, Mail } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/business-contact";
import { ContactFooter } from "@/components/ContactFooter";

export const metadata = {
  title: "Shipping Policy | MAPmobile",
  description: "How MAPmobile delivers products and schedules mobile installations across the Denver Metro.",
};

export default function ShippingPolicy() {
  return (
    <div className="min-h-screen py-32 px-4">
      <div className="mx-auto max-w-4xl">
        <div className="text-center mb-16">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-[10px] font-black uppercase tracking-[0.2em] mb-4">
            <Truck className="h-3 w-3" /> Delivery
          </div>
          <h1 className="text-4xl md:text-6xl font-black uppercase italic mb-6">Shipping Policy</h1>
          <p className="text-foreground/60 font-medium">Last updated: {new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</p>
        </div>

        <div className="glass-card p-8 md:p-12 rounded-[2.5rem] border border-white/5 space-y-12">
          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <MapPin className="h-6 w-6 text-primary" />
              Where We Deliver
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                MAPmobile is a mobile installation business: for Denver Metro addresses we bring the product and the
                technician to you, so nothing is handed to a parcel carrier. Product-only orders outside the immediate
                Metro area ship through our carrier partners.
              </p>
              <p>
                Delivery is priced from the address you enter at checkout. If no rate covers your address, checkout
                will tell you so instead of quoting a price, and our team can confirm coverage by phone.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Truck className="h-6 w-6 text-primary" />
              How Shipping Is Calculated
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>Shipping is calculated from the delivery address and the weight of the items in your cart:</p>
              <ul className="list-disc pl-6 space-y-2">
                <li>Denver Metro deliveries are quoted from our local rate card.</li>
                <li>Shipments outside the Metro area are quoted from our standard rate card, or from live carrier rates when carrier rating is enabled.</li>
                <li>Residential deliveries and Colorado retail delivery fees are included in the quoted amount.</li>
              </ul>
              <p>The shipping amount shown at checkout is the amount charged. It is recalculated on our server from the same rate card, so the price you approve is the price on the invoice.</p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Clock className="h-6 w-6 text-primary" />
              Scheduling and Lead Times
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                Installation appointments are scheduled at checkout from the slots available in your area. Product-only
                orders are packed and dispatched after payment clears; you receive tracking details by email as soon as
                the carrier scans the parcel.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <PackageCheck className="h-6 w-6 text-primary" />
              Receiving Your Order
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <ul className="list-disc pl-6 space-y-2">
                <li>Please inspect the parcel before signing for it.</li>
                <li>Report visible damage to the carrier and to us the same day, with photos where possible.</li>
                <li>For mobile installs, the technician confirms the equipment with you before any work begins.</li>
              </ul>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <AlertCircle className="h-6 w-6 text-primary" />
              Damaged, Missing or Delayed
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>
                If an item arrives damaged or does not arrive, contact us within 48 hours of the delivery scan and we
                will open a claim with the carrier and replace or refund the item under our{" "}
                <a href="/refund-policy" className="text-primary font-bold hover:underline">refund policy</a>. Keep the
                original packaging until the claim is resolved.
              </p>
            </div>
          </section>

          <section className="space-y-4">
            <h2 className="text-2xl font-black uppercase italic flex items-center gap-3">
              <Mail className="h-6 w-6 text-primary" />
              Questions
            </h2>
            <div className="text-foreground/70 leading-relaxed font-medium space-y-4">
              <p>Delivery questions are answered fastest by phone during business hours, or by email any time.</p>
            </div>
          </section>
        </div>

        <div className="mt-16 text-center space-y-6">
          <p className="text-foreground/60 font-bold uppercase tracking-widest text-xs italic">Delivery questions?</p>
          <ContactFooter email={SUPPORT_EMAIL} />
        </div>
      </div>
    </div>
  );
}
