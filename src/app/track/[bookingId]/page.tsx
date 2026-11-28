import Link from "next/link";
import { CalendarDays, Car, CheckCircle2, CreditCard, MapPin, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { formatCalendarDay } from "@/lib/datetime";
import { LocalTime } from "@/components/LocalTime";
import { verifyBookingToken } from "@/lib/booking-access";
import { getServerUser } from "@/lib/supabase-server";
import { PrintButton } from "@/components/PrintButton";
import { GuestEnrollCard } from "@/components/GuestEnrollCard";

export const dynamic = "force-dynamic";

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No show",
};

function money(value: number | string | null | undefined): string {
  return `$${Number(value || 0).toFixed(2)}`;
}

/**
 * The appointment is a calendar day, so it is read from the stored day rather
 * than converted into a zone. Instants (order placed, payment taken) are shown
 * with <LocalTime>, which uses the reader's own clock.
 */
function appointmentDay(value?: string | null): string {
  if (!value) return "Not scheduled";
  const label = formatCalendarDay(value, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return label === "—" ? value : label;
}

function maskEmail(value?: string | null): string {
  const email = (value || "").trim();
  const [local, domain] = email.split("@");
  if (!domain) return "the email on this order";
  return `${local.slice(0, 1) || "*"}${"*".repeat(Math.max(1, local.length - 1))}@${domain}`;
}

function InvalidLink() {
  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-16">
      <Card className="w-full max-w-md bg-white/5 border-white/10">
        <CardContent className="pt-8 text-center space-y-4">
          <ShieldCheck className="h-10 w-10 text-primary mx-auto" />
          <h1 className="text-xl font-black uppercase tracking-tight">This link has expired</h1>
          <p className="text-sm text-foreground/60">
            Tracking links stop working after a while. Sign in with your email to see your orders, or contact us and
            we will send a fresh one.
          </p>
          <div className="flex flex-col gap-3">
            <Button asChild className="blue-gradient text-white border-none h-11 font-black uppercase tracking-widest text-xs">
              <Link href="/track">Use my booking number</Link>
            </Button>
            <Button asChild variant="outline" className="border-white/10 h-11 font-black uppercase tracking-widest text-xs">
              <Link href="/auth/claim">Sign in with my email</Link>
            </Button>
            <Button asChild variant="outline" className="border-white/10 h-11 font-black uppercase tracking-widest text-xs">
              <Link href="/contact">Contact us</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default async function TrackBookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ bookingId: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { bookingId } = await params;
  const { token } = await searchParams;

  const { data: booking, error } = await supabaseAdmin
    .from("bookings")
    .select(
      "id, user_id, customer_email, status, payment_status, total_amount, paid_amount, booking_date, scheduled_time, install_type, service_address, vehicle_year, vehicle_make, vehicle_model, customer_legal_name, created_at"
    )
    .eq("id", bookingId)
    .maybeSingle();

  if (error || !booking) return <InvalidLink />;

  const user = await getServerUser();
  const isOwner = Boolean(user && booking.user_id && booking.user_id === user.id);
  const tokenIsValid = await verifyBookingToken(booking.id, token);

  if (!isOwner && !tokenIsValid) return <InvalidLink />;

  const { data: payments } = await supabaseAdmin
    .from("booking_payments")
    .select("id, amount, status, payment_type, payment_method, created_at")
    .eq("booking_id", booking.id)
    .order("created_at", { ascending: false });

  const paidPayments = (payments || []).filter((payment) => payment.status === "succeeded");
  const balance = Math.max(
    0,
    Math.round((Number(booking.total_amount || 0) - Number(booking.paid_amount || 0)) * 100) / 100
  );
  const vehicle = [booking.vehicle_year, booking.vehicle_make, booking.vehicle_model]
    .filter(Boolean)
    .join(" ");
  const statusLabel = STATUS_LABELS[booking.status] || booking.status;
  const isGuest = !booking.user_id;

  return (
    <div className="min-h-screen py-12 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-primary">Order tracking</p>
          <h1 className="text-3xl font-black uppercase tracking-tight italic mt-1">
            {booking.customer_legal_name ? `Thanks, ${booking.customer_legal_name.split(" ")[0]}` : "Your order"}
          </h1>
          <p className="text-foreground/60 text-sm mt-1">
            Placed <LocalTime value={booking.created_at} /> · Order {booking.id.slice(0, 8).toUpperCase()}
          </p>
        </div>

        <Card className="bg-white/5 border-white/10">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between text-base font-black uppercase tracking-widest">
              <span>{statusLabel}</span>
              <span className="text-primary">{money(booking.total_amount)}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex items-start gap-3">
              <CalendarDays className="h-4 w-4 text-primary mt-0.5" />
              <div>
                <p className="font-bold">{appointmentDay(booking.booking_date)}</p>
                <p className="text-foreground/50">
                  {booking.scheduled_time && booking.scheduled_time !== "No Installation"
                    ? booking.scheduled_time
                    : "Time confirmed by our team"}
                </p>
              </div>
            </div>

            {vehicle && (
              <div className="flex items-start gap-3">
                <Car className="h-4 w-4 text-primary mt-0.5" />
                <div>
                  <p className="font-bold">{vehicle}</p>
                  <p className="text-foreground/50">{booking.install_type || "Mobile installation"}</p>
                </div>
              </div>
            )}

            {booking.service_address && (
              <div className="flex items-start gap-3">
                <MapPin className="h-4 w-4 text-primary mt-0.5" />
                <p className="text-foreground/70">{booking.service_address}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white/5 border-white/10">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base font-black uppercase tracking-widest">
              <CreditCard className="h-4 w-4 text-primary" />
              Payments
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex justify-between text-foreground/60">
              <span>Paid</span>
              <span className="font-bold text-foreground">{money(booking.paid_amount)}</span>
            </div>
            <div className="flex justify-between text-foreground/60">
              <span>Balance due</span>
              <span className={`font-bold ${balance > 0 ? "text-primary" : "text-green-500"}`}>{money(balance)}</span>
            </div>

            {paidPayments.length === 0 ? (
              <p className="text-xs text-foreground/40 uppercase tracking-widest font-bold">
                No card payments recorded yet
              </p>
            ) : (
              <ul className="divide-y divide-white/5">
                {paidPayments.map((payment) => (
                  <li key={payment.id} className="flex items-center justify-between py-2">
                    <div>
                      <p className="font-bold capitalize">
                        {(payment.payment_type || "payment").replace(/_/g, " ")}
                      </p>
                      <p className="text-[10px] uppercase tracking-widest text-foreground/40">
                        <LocalTime value={payment.created_at} />
                        {payment.payment_method ? ` · ${payment.payment_method}` : ""}
                      </p>
                    </div>
                    <span className="font-bold">{money(payment.amount)}</span>
                  </li>
                ))}
              </ul>
            )}

            {balance > 0 && (
              <p className="text-[10px] font-bold uppercase tracking-wider text-foreground/40 leading-relaxed">
                Pay the balance from the payment link in your email, or contact our team.
              </p>
            )}

            <div className="pt-2 border-t border-white/5">
              <PrintButton />
            </div>
          </CardContent>
        </Card>

        {isGuest && tokenIsValid ? (
          <GuestEnrollCard
            bookingId={booking.id}
            token={token || ""}
            emailHint={maskEmail(booking.customer_email)}
          />
        ) : isGuest ? (
          <Card className="bg-primary/5 border-primary/20">
            <CardContent className="pt-6 space-y-3">
              <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
                <CheckCircle2 className="h-4 w-4" />
                Keep this order
              </p>
              <p className="text-sm text-foreground/60">
                Create a free account with a one-time email link and your vehicle, service address and order history
                come with it. Optional — this tracking link keeps working either way.
              </p>
              <Button asChild className="w-full blue-gradient text-white border-none h-11 font-black uppercase tracking-widest text-xs">
                <Link href="/auth/claim">Save my details</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Button asChild variant="outline" className="w-full border-white/10 h-11 font-black uppercase tracking-widest text-xs">
            <Link href="/dashboard">View in my account</Link>
          </Button>
        )}

        <p className="text-center text-[10px] font-bold uppercase tracking-widest text-foreground/30">
          Keep this link private — anyone with it can see this order.
        </p>
      </div>
    </div>
  );
}
