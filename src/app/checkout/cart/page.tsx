"use client";

import { sound } from "@/lib/sound/engine";

import React, { useState, useEffect, Suspense, useCallback, useRef } from "react";
import Cookies from "js-cookie";
import { useCart } from "@/context/CartContext";
import { quoteShippingFee, type ShippingRateRowLike } from "@/lib/shipping-rate-match";
import { GoogleAuthButton } from "@/components/auth/GoogleAuthButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { motion, AnimatePresence } from "framer-motion";
import { ShoppingCart, ArrowLeft, ShieldCheck, Lock, CreditCard, Loader2, CheckCircle, Mail, ShoppingBag, ArrowRight, AlertCircle, Trash2, MapPin, Plus, Home, Building2, AlertTriangle, User, Smartphone, Shield, Eye, EyeOff, UserPlus, Truck, X, LogIn, Minus, Scale, FileText, Anchor, Bike, Wrench, Clock, Sparkles } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { toast } from "sonner";
import { getStripe } from "@/lib/stripe-client";
import { detectVehicleType } from "@/lib/vehicle-type-detector";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { getAvailableSlots, Slot } from "@/lib/availability";
import { supabase } from "@/lib/supabase";
import { ARRIVAL_FEE, depositFor, planAmountDue } from "@/lib/payment-plans";
import { SplitPaymentProgress } from "@/components/SplitPaymentProgress";
import { useRouter, useSearchParams } from "next/navigation";
import { getHarnessFitments, suggestVehicles, type VehicleSuggestion } from "@/lib/vehicle-suggester";
import { CARD_ON_FILE_CONSENT_TEXT, CARD_ON_FILE_POLICY_VERSION, RESTOCKING_FEE } from "@/lib/restocking-policy";
import { birthdayProblem } from "@/lib/profile-requirements";

const stripePromise = getStripe();
const FREE_INSTALL_SERVICE_ID = "95b90d6a-3d6c-4a33-af81-000da028dae7";

/** Fail a stuck request instead of leaving the checkout spinner up forever. */
function withTimeout<T>(promise: PromiseLike<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer)) as Promise<T>;
}

interface ValidationErrors {
  email?: string;
  fullName?: string;
  phone?: string;
  vehicle?: string;
  address?: string;
}

interface PaymentFormProps {
  clientSecret: string;
  amount: number;
  onSuccess: (paymentIntentId: string) => void;
  agreedToTOS: boolean;
  /** e.g. "Card 2 of 3" while a payment is split across several cards. */
  cardProgress?: string;
}

function PaymentForm({ clientSecret, amount, onSuccess, agreedToTOS, cardProgress }: PaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elementsReady, setElementsReady] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || !agreedToTOS || !elementsReady) return;

    setIsProcessing(true);
    setErrorMessage(null);

    const { error, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
      // Redirect-based methods (bank apps, wallets) need a way back.
      confirmParams: { return_url: window.location.href },
    });

    if (error) {
      sound.play("paymentError");
      setErrorMessage(error.message || "Payment failed");
      setIsProcessing(false);
    } else if (paymentIntent && paymentIntent.status === "succeeded") {
      sound.play("paymentSuccess");
      onSuccess(paymentIntent.id);
    } else {
      sound.play("paymentError");
      setErrorMessage("Payment could not be completed. Please try again.");
      setIsProcessing(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="p-4 rounded-xl bg-white/5 border border-white/10 max-h-[400px] overflow-y-auto custom-scrollbar">
        <PaymentElement onReady={() => setElementsReady(true)} options={{ layout: "tabs" }} />
      </div>

      {errorMessage && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
          <p className="text-sm text-red-400">{errorMessage}</p>
        </div>
      )}

      {!agreedToTOS && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-400">Please agree to the Terms of Service above to proceed with payment.</p>
        </div>
      )}

      <Button type="submit" disabled={!stripe || !elements || isProcessing || !agreedToTOS || !elementsReady} className="w-full blue-gradient text-white font-black h-16 text-lg shadow-xl shadow-primary/20 rounded-xl flex flex-col items-center justify-center gap-1">
        {isProcessing ? (
          <><Loader2 className="h-6 w-6 animate-spin" /><span className="text-[10px] opacity-70 uppercase tracking-widest font-bold font-sans">Processing...</span></>
        ) : !elementsReady ? (
          <><Loader2 className="h-6 w-6 animate-spin" /><span className="text-[10px] opacity-70 uppercase tracking-widest font-bold font-sans">Loading Payment...</span></>
        ) : (
          <><span className="flex items-center gap-2">Pay ${amount.toFixed(2)}</span><span className="text-[10px] opacity-70 uppercase tracking-widest font-bold font-sans">Secure Payment</span></>
        )}
      </Button>
      {cardProgress && (
        <p className="text-center text-[10px] font-black uppercase tracking-widest text-primary">{cardProgress}</p>
      )}
    </form>
  );
}

interface ArrivalFeeFormProps {
  clientSecret: string;
  amount: number;
  onSuccess: (paymentIntentId: string) => void;
  onCancel: () => void;
}

function ArrivalFeeForm({ clientSecret, amount, onSuccess, onCancel }: ArrivalFeeFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elementsReady, setElementsReady] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || !elementsReady) return;

    setIsProcessing(true);
    setErrorMessage(null);

    const { error, paymentIntent } = await stripe.confirmPayment({
      elements,
      redirect: "if_required",
      // Redirect-based methods (bank apps, wallets) need a way back.
      confirmParams: { return_url: window.location.href },
    });

    if (error) {
      sound.play("paymentError");
      setErrorMessage(error.message || "Payment failed");
      setIsProcessing(false);
    } else if (paymentIntent && paymentIntent.status === "succeeded") {
      sound.play("paymentSuccess");
      onSuccess(paymentIntent.id);
    } else {
      sound.play("paymentError");
      setErrorMessage("Payment could not be completed. Please try again.");
      setIsProcessing(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="p-4 rounded-xl bg-white/5 border border-white/10 max-h-[400px] overflow-y-auto custom-scrollbar">
        <PaymentElement onReady={() => setElementsReady(true)} options={{ layout: "tabs" }} />
      </div>

      {errorMessage && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
          <p className="text-sm text-red-400">{errorMessage}</p>
        </div>
      )}

      <div className="flex gap-3">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isProcessing} className="flex-1 h-14 border-white/10">
          Cancel
        </Button>
        <Button type="submit" disabled={!stripe || !elements || isProcessing || !elementsReady} className="flex-1 bg-amber-500 hover:bg-amber-600 text-white font-black h-14 text-lg shadow-xl shadow-amber-500/20 rounded-xl">
          {isProcessing ? (
            <Loader2 className="h-6 w-6 animate-spin" />
          ) : !elementsReady ? (
            <Loader2 className="h-6 w-6 animate-spin" />
          ) : (
            <>Pay ${amount.toFixed(2)}</>
          )}
        </Button>
      </div>
    </form>
  );
}

function SuccessView({ withInstall, bookingId, remainingAmount = 0, downPaymentPlan = false, hasProfile = false }: { withInstall: boolean; bookingId?: string; remainingAmount?: number; downPaymentPlan?: boolean; hasProfile?: boolean }) {
  const hasBalance = remainingAmount > 0.004;
  const router = useRouter();
  const [forwarding, setForwarding] = useState(hasProfile);
  const [seconds, setSeconds] = useState(5);

  // A checkout that created or signed into a profile lands on that profile's
  // jobs, where the new job, its balance and the saved cards show up.
  useEffect(() => {
    if (!forwarding) return;
    if (seconds <= 0) {
      router.push("/dashboard/jobs");
      return;
    }
    const timer = setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [forwarding, seconds, router]);
  return (
    <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="max-w-md w-full text-center">
        <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.2, type: "spring", stiffness: 200 }} className="w-24 h-24 mx-auto mb-8 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 flex items-center justify-center shadow-2xl shadow-emerald-500/30">
          <CheckCircle className="h-12 w-12 text-white" />
        </motion.div>
        <h1 className="text-4xl font-black uppercase tracking-tight mb-4">{hasBalance ? (downPaymentPlan ? 'Appointment Scheduled!' : 'Payment Received!') : withInstall ? 'Order & Install Confirmed!' : 'Payment Successful!'}</h1>
        <p className="text-foreground/60 mb-8 leading-relaxed">{hasBalance ? (downPaymentPlan ? `We received your 30% down payment, so your installation is scheduled. $${remainingAmount.toFixed(2)} is due when the technician arrives.` : `We received your payment. $${remainingAmount.toFixed(2)} is still due, so the order stays pending and ships only once it is fully paid.`) : withInstall ? 'Your order and installation are confirmed. Our technician will bring your products directly - no shipping required!' : 'Thank you for your purchase. Your order has been confirmed and a receipt will be sent to your email.'}</p>
        <div className="p-6 rounded-2xl bg-white/5 border border-white/10 mb-8">
          <div className="flex items-center justify-center gap-3 text-primary mb-3"><Mail className="h-5 w-5" /><span className="font-bold text-sm uppercase tracking-widest">Confirmation Sent</span></div>
          <p className="text-sm text-foreground/50">Check your inbox for order details {withInstall ? 'and installation schedule.' : 'and tracking information.'}</p>
        </div>
        {hasProfile && forwarding && (
          <div className="mb-4 flex flex-wrap items-center justify-center gap-3 text-[10px] font-black uppercase tracking-widest text-primary">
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
        <div className="flex flex-col sm:flex-row gap-3">
          {hasBalance && bookingId && (
            <Button asChild className="flex-1 blue-gradient text-white font-bold h-12">
              <Link href={`/checkout/${bookingId}`}>Pay Remaining Balance</Link>
            </Button>
          )}
          <Button asChild className="flex-1 blue-gradient text-white font-bold h-12">
            <Link href="/dashboard/jobs">
              <User className="h-4 w-4 mr-2" />
              Open my jobs
              <ArrowRight className="h-4 w-4 ml-2" />
            </Link>
          </Button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Button asChild variant="outline" className="h-11 border-white/10 text-[10px] font-black uppercase tracking-widest">
            <Link href="/dashboard/payment-methods">
              <CreditCard className="mr-2 h-4 w-4" />
              Payment methods
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-11 border-white/10 text-[10px] font-black uppercase tracking-widest">
            <Link href="/products">
              <ShoppingBag className="mr-2 h-4 w-4" />
              Continue shopping
            </Link>
          </Button>
        </div>

        {!withInstall && (
          <div className="mt-8 p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
            <p className="text-[10px] text-amber-400 font-bold uppercase tracking-wider"><span className="text-amber-300 mr-2">Note:</span>This order is shipping only. If you need installation later, a separate service fee will apply.</p>
          </div>
        )}
      </div>
    </motion.div>
  );
}

interface SignInModalProps { isOpen: boolean; onClose: () => void; onSuccess: (userData: { user: any; profile: any; addresses: any[]; vehicles: any[] }) => void; }

function SignInModal({ isOpen, onClose, onSuccess }: SignInModalProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) { setError("Please enter your email and password"); return; }
    setIsLoading(true);
    setError(null);
    try {
      const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password });
      if (authError) throw authError;
      if (!data.user) throw new Error("Failed to sign in");
      const [addrRes, vehRes, profileRes] = await Promise.all([
        supabase.from("addresses").select("*").eq("user_id", data.user.id),
        supabase.from("vehicles").select("*").eq("user_id", data.user.id),
        supabase.from("profiles").select("*").eq("id", data.user.id).single()
      ]);
      toast.success("Signed in successfully!");
      onSuccess({ user: data.user, profile: profileRes.data, addresses: addrRes.data || [], vehicles: vehRes.data || [] });
      onClose();
    } catch (err: any) { setError(err.message || "Invalid email or password"); } finally { setIsLoading(false); }
  };

  if (!isOpen) return null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={onClose}>
      <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }} onClick={(e) => e.stopPropagation()} className="bg-card border border-white/10 rounded-2xl shadow-2xl max-w-md w-full overflow-hidden">
        <div className="p-6 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3"><div className="p-2 rounded-xl bg-primary/10"><LogIn className="h-5 w-5 text-primary" /></div><div><h3 className="text-lg font-black uppercase tracking-tight">Sign In</h3><p className="text-[10px] text-foreground/60">Continue with your existing account</p></div></div>
          <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-xl transition-colors"><X className="h-5 w-5" /></button>
        </div>
        <form onSubmit={handleSignIn} className="p-6 space-y-4">
          <div className="p-4 rounded-xl bg-green-500/10 border border-green-500/20"><p className="text-[10px] text-green-400 font-bold uppercase tracking-widest"><CheckCircle className="h-3 w-3 inline mr-1" />Your cart items will be preserved & fields auto-filled</p></div>
          <div className="relative"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" /><Input type="email" placeholder="Email Address" value={email} onChange={(e) => setEmail(e.target.value)} className="bg-white/5 border-white/10 h-12 pl-10" /></div>
          <div className="relative"><Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" /><Input type={showPassword ? "text" : "password"} placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className="bg-white/5 border-white/10 h-12 pl-10 pr-10" /><button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-foreground/40 hover:text-foreground/60">{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div>
          {error && <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20"><p className="text-xs text-red-400">{error}</p></div>}
          <Button type="submit" disabled={isLoading} className="w-full blue-gradient text-white font-black h-12 uppercase tracking-widest">{isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : "Sign In & Continue"}</Button>
          <div className="flex items-center gap-3"><span className="h-px flex-1 bg-white/10" /><span className="text-[8px] font-black uppercase tracking-widest text-foreground/30">or</span><span className="h-px flex-1 bg-white/10" /></div>
          <GoogleAuthButton next={typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/checkout/cart"} label="Sign in with Google" />
          <p className="text-center text-[9px] text-foreground/40 uppercase tracking-widest font-bold">Don&apos;t have an account? Create one below instead</p>
        </form>
      </motion.div>
    </motion.div>
  );
}

interface TermsModalProps { isOpen: boolean; onClose: () => void; onAccept: () => void; includeFreeInstall: boolean; }

function TermsModal({ isOpen, onClose, onAccept, includeFreeInstall }: TermsModalProps) {
  const [hasScrolledToBottom, setHasScrolledToBottom] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const handleScroll = () => {
    if (scrollRef.current) {
      const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
      if (scrollTop + clientHeight >= scrollHeight - 20) setHasScrolledToBottom(true);
    }
  };

  if (!isOpen) return null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={onClose}>
      <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }} onClick={(e) => e.stopPropagation()} className="bg-card border border-white/10 rounded-2xl shadow-2xl max-w-2xl w-full max-h-[85vh] overflow-hidden flex flex-col">
        <div className="p-6 border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3"><div className="p-2 rounded-xl bg-primary/10"><Scale className="h-5 w-5 text-primary" /></div><div><h3 className="text-lg font-black uppercase tracking-tight">Terms of Service</h3><p className="text-[10px] text-foreground/60">Please read and accept to continue</p></div></div>
          <button onClick={onClose} className="p-2 hover:bg-white/10 rounded-xl transition-colors"><X className="h-5 w-5" /></button>
        </div>
        
        <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar">
          <section className="space-y-3">
            <h4 className="text-sm font-black uppercase tracking-widest text-primary flex items-center gap-2"><span className="h-6 w-6 rounded-lg bg-primary/10 flex items-center justify-center text-xs">1</span>Agreement to Terms</h4>
            <p className="text-sm text-foreground/70 leading-relaxed">By accessing or using MAPmobile&apos;s services, including our website and mobile installation services, you agree to be bound by these Terms of Service. MAPmobile is a mobile automotive and marine electronics installation service operating in the Denver Metro area.</p>
          </section>
          <section className="space-y-3">
            <h4 className="text-sm font-black uppercase tracking-widest text-primary flex items-center gap-2"><span className="h-6 w-6 rounded-lg bg-primary/10 flex items-center justify-center text-xs">2</span>Service Appointments</h4>
            <ul className="text-sm text-foreground/70 leading-relaxed space-y-2 list-disc pl-5">
              <li>Customers must provide a safe and legal location for installation (private driveway, garage, etc.).</li>
              <li>An adult (18+) must be present for the duration of the installation or at the beginning and end as agreed upon.</li>
              <li>Cancellations or rescheduling requests must be made at least 24 hours in advance.</li>
            </ul>
          </section>
          <section className="space-y-3">
              <h4 className="text-sm font-black uppercase tracking-widest text-primary flex items-center gap-2"><span className="h-6 w-6 rounded-lg bg-primary/10 flex items-center justify-center text-xs">3</span>Pricing and Payment</h4>
              <p className="text-sm text-foreground/70 leading-relaxed font-bold">Full payment of the Grand Total is a mandatory prerequisite for the commencement of any installation or service provision. Exceptions to this policy will only be considered if substantiated by a formally executed, written agreement.</p>
              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 mt-2">
                <p className="text-[10px] text-amber-400 font-bold uppercase tracking-wider"><span className="text-amber-300">Payment options:</span> pay in full now, or pay part now and settle the rest later. Any payment can be split across several cards. A partial payment on a product-only order requires a profile so the balance can be tracked; installation checkouts require a profile for scheduling. With an installation in the order you can also schedule with a 30% down payment, or pay on arrival by paying the 30% down payment plus a $10 arrival fee today and settling the rest on site. Product-only orders ship only once the total is settled, unless they are converted to a 30% down installation job.</p>
              </div>
            </section>
          <section className="space-y-3">
            <h4 className="text-sm font-black uppercase tracking-widest text-primary flex items-center gap-2"><span className="h-6 w-6 rounded-lg bg-primary/10 flex items-center justify-center text-xs">4</span>Warranty and Liability</h4>
            <p className="text-sm text-foreground/70 leading-relaxed">MAPmobile warrants the labor for our installations for a period of 12 months from the date of service. This warranty covers the installation work only, not the products themselves. Product warranties are provided by the respective manufacturers.</p>
          </section>
          {includeFreeInstall && (
            <section className="space-y-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
              <h4 className="text-sm font-black uppercase tracking-widest text-amber-400 flex items-center gap-2"><AlertTriangle className="h-4 w-4" />Cancellation Policy</h4>
              <p className="text-sm text-amber-400/80 leading-relaxed font-bold">A $20.00 restocking fee applies to all cancellations within 24 hours of the installation window. By proceeding, you acknowledge and accept this policy.</p>
            </section>
          )}
          <section className="space-y-3">
            <h4 className="text-sm font-black uppercase tracking-widest text-primary flex items-center gap-2"><span className="h-6 w-6 rounded-lg bg-primary/10 flex items-center justify-center text-xs">5</span>Customer-Provided Equipment</h4>
            <p className="text-sm text-foreground/70 leading-relaxed">While we install customer-provided equipment, we do not warrant the functionality of such equipment. If equipment is found to be defective during or after installation, additional labor charges may apply for diagnosis or replacement.</p>
          </section>
        </div>

        <div className="p-6 border-t border-white/10 shrink-0 space-y-4">
          {!hasScrolledToBottom && <p className="text-[10px] text-amber-400 font-bold uppercase tracking-widest text-center"><AlertCircle className="h-3 w-3 inline mr-1" />Please scroll to read all terms before accepting</p>}
          <div className="flex gap-3">
            <Button variant="outline" onClick={onClose} className="flex-1 h-12 border-white/10">Cancel</Button>
            <Button onClick={onAccept} disabled={!hasScrolledToBottom} className="flex-1 h-12 blue-gradient text-white font-black uppercase tracking-widest">{hasScrolledToBottom ? (<><CheckCircle className="h-4 w-4 mr-2" />I Accept</>) : "Scroll to Accept"}</Button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

function CartCheckoutContent() {
  const searchParams = useSearchParams();
  
  const { cart, totalItems, clearCart, removeFromCart, updateQuantity, addServiceToCart, getInstallation } = useCart();
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [payableAmount, setPayableAmount] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agreedToTOS, setAgreedToTOS] = useState(false);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"now" | "deposit" | "arrival" | "partial">("now");
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<{ code: string; discount: number } | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [cardOnFileConsent, setCardOnFileConsent] = useState(false);
  const [partialAmountInput, setPartialAmountInput] = useState("");
  const [successRemaining, setSuccessRemaining] = useState(0);
  const [successPlan, setSuccessPlan] = useState<"full" | "deposit" | "arrival" | "partial" | "now" | null>(null);
  const [successHasProfile, setSuccessHasProfile] = useState(false);
  const [depositAmount, setDepositAmount] = useState(0);
  const [arrivalFeeClientSecret, setArrivalFeeClientSecret] = useState<string | null>(null);
  const [showArrivalFeePayment, setShowArrivalFeePayment] = useState(false);
  const [feePlan, setFeePlan] = useState<"deposit" | "arrival">("deposit");
  // Paying the partial amount across several cards: each card is its own charge.
  const [splitAcrossCards, setSplitAcrossCards] = useState(false);
  const [cardInputs, setCardInputs] = useState<string[]>(["", ""]);
  const [splitLegs, setSplitLegs] = useState<number[]>([]);
  const [splitIndex, setSplitIndex] = useState(0);
  const [splitPaidCents, setSplitPaidCents] = useState(0);
  const [splitResumeIndex, setSplitResumeIndex] = useState<number | null>(null);
  const [splitPreparing, setSplitPreparing] = useState(false);
  const [splitError, setSplitError] = useState<string | null>(null);

  const [addresses, setAddresses] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<any>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<any>(null);
  const [newAddress, setNewAddress] = useState({ street: "", city: "", state: "", zip_code: "", label: "Home" });
  const [newVehicle, setNewVehicle] = useState({ make: "", model: "", year: "", type: "Sedan" });
  const [vehicleQuery, setVehicleQuery] = useState("");
  const [vehicleSuggestions, setVehicleSuggestions] = useState<VehicleSuggestion[]>([]);

  // Fitment-aware suggestions: the harness in the cart narrows the likely makes
  // and models, so a vague query like "ford ram" still surfaces usable choices.
  useEffect(() => {
    const query = vehicleQuery.trim();
    if (query.length < 2) {
      setVehicleSuggestions([]);
      return;
    }
    const timer = setTimeout(() => {
      const fitments = getHarnessFitments(cart.filter((item) => !item.isService));
      setVehicleSuggestions(suggestVehicles(query, fitments));
    }, 250);
    return () => clearTimeout(timer);
  }, [vehicleQuery, cart]);

  const applyVehicleSuggestion = (suggestion: VehicleSuggestion) => {
    setSelectedVehicle(null);
    setNewVehicle({
      make: suggestion.make,
      model: suggestion.model,
      year: suggestion.year,
      type: suggestion.type,
    });
    setVehicleQuery("");
    setVehicleSuggestions([]);
    toast.success(`Vehicle set to ${suggestion.year} ${suggestion.make} ${suggestion.model}`);
  };
  // Every active shipping_rates row; the one that covers the address is picked
  // with the same rule the API uses.
  const [shippingRateRows, setShippingRateRows] = useState<ShippingRateRowLike[]>([]);
  const [upsRates, setUpsRates] = useState<Array<{ code: string; name: string; amount: number; transitDays?: number | null }>>([]);
  const [selectedRateCode, setSelectedRateCode] = useState<string | null>(null);
  const [shippingSource, setShippingSource] = useState<"ups" | "fallback">("fallback");
  // Which carrier actually priced the order. "table" means the shop's own
  // shipping_rates row quoted it because UPS is not configured.
  const [shippingCarrier, setShippingCarrier] = useState<"ups" | "table" | null>(null);
  const [shippingWarning, setShippingWarning] = useState<string | null>(null);
  // True when no rate row covers the address. Checkout must refuse to price the
  // order rather than treating it as free shipping.
  const [shippingUnavailable, setShippingUnavailable] = useState(false);
  const [shippingQuoteState, setShippingQuoteState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [user, setUser] = useState<any>(null);
  // True once the stored session has been read, so nothing starts a payment
  // while the cart still believes the customer is a guest.
  const [sessionChecked, setSessionChecked] = useState(false);

  const [deploymentChoice, setDeploymentChoice] = useState<"shipping" | "install">("shipping");
  const rawInstallation = getInstallation();
  // The old $0 install service was a product-like row. It is now only a
  // deployment option, so never treat it as a billable package.
  const cartInstallation = rawInstallation && rawInstallation.id !== FREE_INSTALL_SERVICE_ID
    ? rawInstallation
    : undefined;
  const requiresInstallation = Boolean(cartInstallation) || deploymentChoice === "install";
  const includeFreeInstall = requiresInstallation;
  // Remote starts, bypass modules, and vehicle-specific T-harnesses have to be
  // flashed/programmed for the customer's vehicle even when nothing is installed.
  const PROGRAMMING_ITEM_PATTERN = /remote\s?start|bypass|immobilizer|programming|flashing/i;
  const VEHICLE_SPECIFIC_PATTERN = /t[- ]?harness|vehicle[- ]?specific|vehicle[- ]?fit|fitment|dash kit|dash mounting kit|dash installation kit|wiring harness|radio replacement|replacement interface|amplifier interface|radiopro|amppro|maestro|\b(ford|chevrolet|chevy|gmc|toyota|honda|nissan|jeep|dodge|ram|subaru|mazda|hyundai|kia|tesla|bmw|mercedes|audi|volkswagen|vw|lexus|acura|infiniti|cadillac|buick|chrysler|mitsubishi|volvo|land rover|jaguar|porsche)\b/i;
  const programmingItems = cart.filter(
    (item) => !item.isService && PROGRAMMING_ITEM_PATTERN.test(`${item.name} ${item.sub_category || ''}`)
  );
  const vehicleSpecificItems = cart.filter((item) =>
    !item.isService &&
    (PROGRAMMING_ITEM_PATTERN.test(`${item.name} ${item.sub_category || ''}`) ||
      VEHICLE_SPECIFIC_PATTERN.test(`${item.name} ${item.sub_category || ''}`))
  );
  const requiresVehicle = requiresInstallation || vehicleSpecificItems.length > 0;
  // Products broken out of a package keep their origin so the cart can offer the
  // package (which already includes installation) instead of a free-install code.
  const brokenPackageIds = Array.from(
    new Set(cart.map((item) => item.sourcePackageId).filter((id): id is string => Boolean(id)))
  );
  const [addressType, setAddressType] = useState<"residential" | "business">("residential");
  const [businessAuthorized, setBusinessAuthorized] = useState(false);
  const [legalName, setLegalName] = useState("");
  const [preferredName, setPreferredName] = useState("");
  const [techContactPhone, setTechContactPhone] = useState("");

  // A legacy $0 "free install" line is not a product; treat it as the
  // deployment option and remove the row so it can never be charged.
  useEffect(() => {
    const freeLine = cart.find((item) => item.isService && item.id === FREE_INSTALL_SERVICE_ID);
    if (freeLine) {
      setDeploymentChoice("install");
      removeFromCart(freeLine.id);
    }
  }, [cart, removeFromCart]);

  // Deep links from the old booking page and the installations page land on
  // this one checkout. The package becomes the selected install option here.
  const serviceParam = searchParams.get("serviceId");
  const freeInstallParam = searchParams.get("install") === "free";

  useEffect(() => {
    if (freeInstallParam) setDeploymentChoice("install");
  }, [freeInstallParam]);

  useEffect(() => {
    if (!serviceParam) return;
    let cancelled = false;
    // Wait for the cart provider to hydrate its saved cart first.
    const timer = setTimeout(async () => {
      const { data } = await supabase.from("services").select("*").eq("id", serviceParam).maybeSingle();
      if (cancelled || !data) return;
      if (data.id === FREE_INSTALL_SERVICE_ID) {
        setDeploymentChoice("install");
        return;
      }
      addServiceToCart(data);
      setDeploymentChoice("install");
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [serviceParam, addServiceToCart]);

  // Reinstalling a package that was split into products stays on this page.
  const handleAddFreeInstall = async () => {
    const packageIds = Array.from(
      new Set(cart.map((item) => item.sourcePackageId).filter((id): id is string => Boolean(id)))
    );

    if (packageIds.length === 1) {
      const { data: service } = await supabase
        .from("services")
        .select("*")
        .eq("id", packageIds[0])
        .maybeSingle();

      if (service) {
        cart
          .filter((item) => item.sourcePackageId === service.id)
          .forEach((item) => removeFromCart(item.id));
        addServiceToCart(service);
        setDeploymentChoice("install");
        toast.success(`${service.name} restored with installation included.`);
        return;
      }
    }

    // No package: this is the free installation deployment option.
    setDeploymentChoice("install");
    toast.success("Free installation selected. Add your vehicle and appointment below.");
  };

  const [selectedDate, setSelectedDate] = useState<Date | undefined>(new Date());
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [availableSlots, setAvailableSlots] = useState<Slot[]>([]);
  const [fetchingAvailability, setFetchingAvailability] = useState(false);

  const [guestEmail, setGuestEmail] = useState("");
  const [guestName, setGuestName] = useState("");
  // Asked for with the account: the finish-account gate needs it, so collecting
  // it here keeps the customer in the cart instead of sending them to /welcome.
  const [accountBirthday, setAccountBirthday] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [hasLoadedCookies, setHasLoadedCookies] = useState(false);

  // Load the saved checkout on mount, so a reload, a detour to another page or
  // a return the next day continues where the customer left off.
  useEffect(() => {
    const savedData = Cookies.get("checkout_form_data");
    if (savedData) {
      try {
        const parsed = JSON.parse(savedData);
        if (parsed.guestEmail) setGuestEmail(parsed.guestEmail);
        if (parsed.guestName) setGuestName(parsed.guestName);
        if (parsed.legalName) setLegalName(parsed.legalName);
        if (parsed.preferredName) setPreferredName(parsed.preferredName);
        if (parsed.techContactPhone) setTechContactPhone(parsed.techContactPhone);
        if (parsed.newAddress) setNewAddress(parsed.newAddress);
        if (parsed.newVehicle) setNewVehicle(parsed.newVehicle);
        if (parsed.addressType) setAddressType(parsed.addressType);
        if (parsed.businessAuthorized !== undefined) setBusinessAuthorized(parsed.businessAuthorized);
        if (parsed.selectedDate) {
          const saved = new Date(parsed.selectedDate);
          if (!Number.isNaN(saved.getTime())) setSelectedDate(saved);
        }
        if (parsed.selectedTime) setSelectedTime(parsed.selectedTime);
        const savedChoice = parsed.deploymentChoice === "install" ? "install" : parsed.deploymentChoice === "shipping" ? "shipping" : null;
        if (savedChoice) setDeploymentChoice(savedChoice);
        if (["now", "deposit", "arrival", "partial"].includes(parsed.paymentMethod)) {
          // The down-payment plans only exist on an installation order.
          setPaymentMethod(savedChoice === "install" || parsed.paymentMethod === "now" || parsed.paymentMethod === "partial"
            ? parsed.paymentMethod
            : "now");
        }
        if (parsed.cardOnFileConsent) setCardOnFileConsent(true);
        if (parsed.splitAcrossCards) setSplitAcrossCards(true);
        if (Array.isArray(parsed.cardInputs) && parsed.cardInputs.length > 0) {
          setCardInputs(parsed.cardInputs.map((value: unknown) => String(value)));
        }
        if (parsed.partialAmountInput) setPartialAmountInput(String(parsed.partialAmountInput));
        if (parsed.promoInput) setPromoInput(String(parsed.promoInput));
      } catch (e) {
        console.error("Failed to parse checkout cookies", e);
      }
    }

    // The accepted terms and the card-on-file tick are kept for this tab only,
    // so a short detour to "finish your account" does not throw them away.
    try {
      const draft = JSON.parse(sessionStorage.getItem("checkout_resume_draft") || "null");
      if (draft) {
        if (draft.agreedToTOS) setAgreedToTOS(true);
        if (draft.cardOnFileConsent) setCardOnFileConsent(true);
      }
    } catch {}

    setHasLoadedCookies(true);
  }, []);

  // Save the checkout to cookies on change: 7 days, so the customer does not
  // type the same address, vehicle, schedule and plan again in the same flow.
  useEffect(() => {
    if (!hasLoadedCookies) return;

    const dataToSave = {
      guestEmail,
      guestName,
      legalName,
      preferredName,
      techContactPhone,
      newAddress,
      newVehicle,
      addressType,
      businessAuthorized,
      selectedAddressId: selectedAddress?.id,
      selectedVehicleId: selectedVehicle?.id,
      selectedDate: selectedDate ? selectedDate.toISOString() : null,
      selectedTime,
      deploymentChoice,
      paymentMethod,
      cardOnFileConsent,
      splitAcrossCards,
      cardInputs,
      partialAmountInput,
      promoInput,
    };
    Cookies.set("checkout_form_data", JSON.stringify(dataToSave), { expires: 7 });
  }, [guestEmail, guestName, legalName, preferredName, techContactPhone, newAddress, newVehicle, addressType, businessAuthorized, selectedAddress, selectedVehicle, selectedDate, selectedTime, deploymentChoice, paymentMethod, cardOnFileConsent, splitAcrossCards, cardInputs, partialAmountInput, promoInput, hasLoadedCookies]);

  // Remember where on the page the customer was, and put them back there.
  useEffect(() => {
    if (!hasLoadedCookies) return;
    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      let y = 0;
      try {
        y = Number(sessionStorage.getItem("checkout_scroll_y") || "0");
      } catch {}
      if (y > 200) window.scrollTo({ top: y, behavior: "auto" });
    };
    const timer = setTimeout(restore, 700);
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        try {
          sessionStorage.setItem("checkout_scroll_y", String(window.scrollY));
        } catch {}
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [hasLoadedCookies]);

  // The plan and the consents already given, kept for this tab only, so a short
  // detour to finish the account does not throw them away.
  useEffect(() => {
    if (!hasLoadedCookies) return;
    try {
      sessionStorage.setItem(
        "checkout_resume_draft",
        JSON.stringify({
          agreedToTOS,
          paymentMethod,
          cardOnFileConsent,
          selectedDate: selectedDate ? selectedDate.toISOString() : null,
          selectedTime,
          deploymentChoice,
        })
      );
    } catch {}
  }, [hasLoadedCookies, agreedToTOS, paymentMethod, cardOnFileConsent, selectedDate, selectedTime, deploymentChoice]);

  const [showSignInModal, setShowSignInModal] = useState(false);
  const [validationErrors, setValidationErrors] = useState<ValidationErrors>({});
  const [isValidating, setIsValidating] = useState(false);
  const validationTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const loadUserData = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      setUser(session.user);
      const [addrRes, vehRes, profileRes] = await Promise.all([
        supabase.from("addresses").select("*").eq("user_id", session.user.id),
        supabase.from("vehicles").select("*").eq("user_id", session.user.id),
        supabase.from("profiles").select("*").eq("id", session.user.id).single()
      ]);
      
      const addrs = addrRes.data || [];
      const vehs = vehRes.data || [];
      setAddresses(addrs);
      setVehicles(vehs);

      // Restore selected items from cookies if they exist
      const savedData = Cookies.get("checkout_form_data");
      let cookieAddressId, cookieVehicleId;
      if (savedData) {
        try {
          const parsed = JSON.parse(savedData);
          cookieAddressId = parsed.selectedAddressId;
          cookieVehicleId = parsed.selectedVehicleId;
        } catch {}
      }

      if (cookieAddressId) {
        const found = addrs.find(a => a.id === cookieAddressId);
        if (found) setSelectedAddress(found);
        else if (addrs[0]) setSelectedAddress(addrs[0]);
      } else if (addrs[0] && !selectedAddress) {
        setSelectedAddress(addrs[0]);
      }

      if (cookieVehicleId) {
        const found = vehs.find(v => v.id === cookieVehicleId);
        if (found) setSelectedVehicle(found);
        else if (vehs[0]) setSelectedVehicle(vehs[0]);
      } else if (vehs[0] && !selectedVehicle) {
        setSelectedVehicle(vehs[0]);
      }

      if (profileRes.data) {
        setLegalName(prev => prev || profileRes.data.full_name || "");
        setPreferredName(prev => prev || profileRes.data.full_name?.split(' ')[0] || "");
        setTechContactPhone(prev => prev || profileRes.data.phone_number || "");
        setGuestEmail(prev => prev || session.user.email || "");
        setGuestName(prev => prev || profileRes.data.full_name || "");
      }
    }
    setSessionChecked(true);
  };

  useEffect(() => {
    async function init() {
      await loadUserData();
      const { data: ratesData } = await supabase.from("shipping_rates").select("*").eq("active", true);
      setShippingRateRows((ratesData as ShippingRateRowLike[] | null) ?? []);
    }
    init();
  }, []);

  useEffect(() => {
    async function fetchAvailability() {
      if (!selectedDate || !requiresInstallation) return;
      setFetchingAvailability(true);
      try {
        const slots = await getAvailableSlots(selectedDate);
        const now = new Date();
        const filteredSlots = slots.map(slot => {
          const [start] = slot.time.split(' - ');
          const [time, period] = start.split(' ');
          let [hours, minutes] = time.split(':').map(Number);
          if (period === 'PM' && hours !== 12) hours += 12;
          if (period === 'AM' && hours === 12) hours = 0;
          const slotDate = new Date(selectedDate);
          slotDate.setHours(hours, minutes, 0, 0);
          if (slotDate < now) return { ...slot, available: false };
          return slot;
        });
        setAvailableSlots(filteredSlots);
        if (selectedTime) {
          const stillAvailable = filteredSlots.find(s => s.time === selectedTime && s.available);
          if (!stillAvailable) setSelectedTime(null);
        }
      } catch { toast.error("Failed to load availability"); } finally { setFetchingAvailability(false); }
    }
    fetchAvailability();
  }, [selectedDate, requiresInstallation]);

  const runValidation = useCallback(async () => {
    setIsValidating(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch("/api/validate-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          email: guestEmail || user?.email,
          fullName: legalName || guestName,
          phone: techContactPhone,
          vehicle: !selectedVehicle && newVehicle.make ? newVehicle : null,
          address: !selectedAddress && newAddress.street ? newAddress : null
        })
      });
      const data = await response.json();
      setValidationErrors(data.errors || {});
      if (data.autoDetectedType && !selectedVehicle && newVehicle.make) {
        setNewVehicle(prev => ({ ...prev, type: data.autoDetectedType }));
      }
    } catch { } finally { clearTimeout(timer); setIsValidating(false); }
  }, [guestEmail, user?.email, legalName, guestName, techContactPhone, newVehicle, newAddress, selectedVehicle, selectedAddress]);

  useEffect(() => {
    if (validationTimeoutRef.current) clearTimeout(validationTimeoutRef.current);
    validationTimeoutRef.current = setTimeout(() => {
      if (guestEmail || guestName || legalName || techContactPhone || newVehicle.make || newAddress.street) runValidation();
    }, 800);
    return () => { if (validationTimeoutRef.current) clearTimeout(validationTimeoutRef.current); };
  }, [guestEmail, guestName, legalName, techContactPhone, newVehicle, newAddress, runValidation]);

    const selectedShippingRate = upsRates.find(rate => rate.code === selectedRateCode) || null;

    const calculateShippingFee = () => {
      // Products are delivered by the technician for any scheduled installation.
      if (requiresInstallation) return 0;
      if (selectedShippingRate) return selectedShippingRate.amount;
      const productsOnly = cart.filter(item => !item.isService);
      if (productsOnly.length === 0) return 0;

      const totalWeight = productsOnly.reduce((sum, item) => sum + (Number(item.weight_lbs || 2.5) * item.quantity), 0);

      // Same selection and same formula as /api/shipping/rates — both live in
      // lib/shipping-rate-match so the two can never quote different prices.
      const quote = quoteShippingFee(
        shippingRateRows,
        { state: shippingState, zip: shippingZip },
        { weightLbs: totalWeight, residential: addressType === "residential" }
      );

      // Uncovered address: the order is not shippable, so it has no fee.
      if (!quote) return 0;
      return quote.amount;
    };

    const getShippingBaseFee = () => calculateShippingFee();

    const productItemsKey = cart
      .filter(item => !item.isService)
      .map(item => `${item.id}:${item.quantity}`)
      .join(",");

    const shippingZip = (selectedAddress?.zip_code || newAddress.zip_code || "").trim();
    const shippingState = (selectedAddress?.state || newAddress.state || "").trim().toUpperCase();

    // Quote live UPS rates once we know where the order ships.
    useEffect(() => {
      if (requiresInstallation || !productItemsKey) {
        setUpsRates([]);
        setSelectedRateCode(null);
        setShippingCarrier(null);
        setShippingWarning(null);
        setShippingUnavailable(false);
        setShippingQuoteState("idle");
        return;
      }

      if (!/^\d{5}(-\d{4})?$/.test(shippingZip) || shippingState.length !== 2) {
        setUpsRates([]);
        setSelectedRateCode(null);
        setShippingSource("fallback");
        setShippingCarrier(null);
        setShippingWarning(null);
        setShippingUnavailable(false);
        setShippingQuoteState("idle");
        return;
      }

      let cancelled = false;
      setShippingQuoteState("loading");

      const timer = setTimeout(async () => {
        try {
          const response = await fetch("/api/shipping/rates", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              address: {
                street: selectedAddress?.street || newAddress.street,
                city: selectedAddress?.city || newAddress.city,
                state: shippingState,
                zip_code: shippingZip,
              },
              residential: addressType === "residential",
              items: cart.filter(item => !item.isService).map(item => ({ id: item.id, quantity: item.quantity })),
            }),
          });

          const data = await response.json();
          if (cancelled) return;

          const rates = Array.isArray(data.rates) ? data.rates : [];
          setUpsRates(rates);
          setShippingSource(data.source === "ups" ? "ups" : "fallback");
          setShippingCarrier(data.carrier === "ups" ? "ups" : data.carrier === "table" ? "table" : null);
          setShippingWarning(typeof data.warning === "string" ? data.warning : null);
          setShippingUnavailable(data.code === "SHIPPING_UNAVAILABLE");
          setSelectedRateCode(previous =>
            rates.some((rate: { code: string }) => rate.code === previous)
              ? previous
              : rates.find((rate: { code: string }) => rate.code === "03")?.code || rates[0]?.code || null
          );
          setShippingQuoteState("done");
        } catch {
          if (!cancelled) {
            setUpsRates([]);
            setSelectedRateCode(null);
            setShippingCarrier(null);
            setShippingUnavailable(false);
            setShippingWarning("Live shipping rates are unavailable right now — standard shipping has been applied.");
            setShippingQuoteState("error");
          }
        }
      }, 400);

      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [requiresInstallation, productItemsKey, shippingZip, shippingState, addressType]);

    const getProductsSubtotal = () => {
      return cart.filter(item => !item.isService).reduce((sum, item) => sum + (Number(item.price) * item.quantity), 0);
    };

    const getInstallPackagesSubtotal = () => {
      return cart
        .filter(item => item.isService && item.id !== FREE_INSTALL_SERVICE_ID)
        .reduce((sum, item) => sum + (Number(item.price) * item.quantity), 0);
    };

    const promoCartKey = cart.map(item => `${item.id}:${item.quantity}`).join("|");

    const checkPromo = async (code: string) => {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch("/api/promo/validate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ code, productSubtotal: getProductsSubtotal() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.error) {
        return { error: (data && data.error) || "That promo code can't be used." } as const;
      }
      return { code: String(data.code), discount: Number(data.discount) || 0 } as const;
    };

    const applyPromo = async () => {
      const code = promoInput.trim();
      if (!code) return;
      setPromoBusy(true);
      setPromoError(null);
      try {
        const result = await checkPromo(code);
        if ("error" in result) {
          setPromo(null);
          setPromoError(result.error);
          return;
        }
        setPromo({ code: result.code, discount: result.discount });
        setPromoInput(result.code);
        toast.success(`Promo applied: $${result.discount.toFixed(2)} off`);
      } catch {
        setPromoError("Could not check that promo code.");
      } finally {
        setPromoBusy(false);
      }
    };

    // A code that was valid on a bigger cart may stop qualifying when items are
    // removed, so re-check it whenever the cart contents change.
    useEffect(() => {
      if (!promo) return;
      let cancelled = false;
      (async () => {
        try {
          const result = await checkPromo(promo.code);
          if (cancelled) return;
          if ("error" in result) {
            setPromo(null);
            setPromoError(result.error);
          } else {
            setPromo({ code: result.code, discount: result.discount });
          }
        } catch {
          // Keep the current discount; the server re-checks at payment time.
        }
      })();
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [promoCartKey]);

  const [taxQuote, setTaxQuote] = useState<{
    status: "idle" | "loading" | "done" | "error";
    taxAmount: number;
    salesTax: number;
    retailDeliveryFee: number;
    /** "fallback" means the shop's own rate priced it, not a Stripe registration. */
    source?: "stripe" | "fallback";
    ratePercent?: number;
    error?: string;
  }>({ status: "idle", taxAmount: 0, salesTax: 0, retailDeliveryFee: 0 });
  // Bumped by "Try tax again", so a failed quote can be retried without
  // changing the address.
  const [taxRetry, setTaxRetry] = useState(0);

  const cartTaxKey = cart
    .filter((item) => item.id !== FREE_INSTALL_SERVICE_ID)
    .map((item) => `${item.id}:${item.quantity}:${item.isService ? "service" : "product"}`)
    .join("|");

  useEffect(() => {
    const address = {
      street: selectedAddress?.street || newAddress.street,
      city: selectedAddress?.city || newAddress.city,
      state: selectedAddress?.state || newAddress.state,
      zip_code: selectedAddress?.zip_code || newAddress.zip_code,
    };

    if (!cartTaxKey || !address.street || !address.city || !address.state || !address.zip_code) {
      setTaxQuote({ status: "idle", taxAmount: 0, salesTax: 0, retailDeliveryFee: 0 });
      return;
    }

    let cancelled = false;
    setTaxQuote((previous) => ({ ...previous, status: "loading", error: undefined }));

    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/tax/calculate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cartItems: cart
              .filter((item) => item.id !== FREE_INSTALL_SERVICE_ID)
              .map((item) => ({
                id: item.id,
                quantity: item.quantity,
                isService: Boolean(item.isService),
              })),
            shippingFee: calculateShippingFee(),
            address,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok) {
          setTaxQuote({
            status: "error",
            taxAmount: 0,
            salesTax: 0,
            retailDeliveryFee: 0,
            error: data.error || "Could not calculate tax for this address",
          });
          return;
        }
        setTaxQuote({
          status: "done",
          taxAmount: Number(data.taxAmount || 0),
          salesTax: Number(data.salesTax || 0),
          retailDeliveryFee: Number(data.retailDeliveryFee || 0),
          source: data.source === "fallback" ? "fallback" : "stripe",
          ratePercent: Number(data.ratePercent || 0),
        });
      } catch {
        if (!cancelled) {
          setTaxQuote({
            status: "error",
            taxAmount: 0,
            salesTax: 0,
            retailDeliveryFee: 0,
            error: "Could not calculate tax for this address",
          });
        }
      }
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cartTaxKey, shippingZip, shippingState, addressType, selectedRateCode, requiresInstallation, shippingRateRows, upsRates, taxRetry]);

  const productsAndInstallTotal =
    getProductsSubtotal() + getInstallPackagesSubtotal() + calculateShippingFee() + taxQuote.taxAmount;
  const depositPreview = requiresInstallation ? depositFor(productsAndInstallTotal) : 0;
  const partialPreview = Number(partialAmountInput) > 0 ? Math.round(Number(partialAmountInput) * 100) / 100 : 0;

  const promoDiscount = promo ? Math.min(promo.discount, getProductsSubtotal()) : 0;
  const totalWithShipping = Math.max(0, productsAndInstallTotal - promoDiscount);

  // The amount the selected plan charges today. Splitting a payment divides
  // this number, so every plan shares one definition of "due now".
  const dueToday = planAmountDue(
    paymentMethod === "now" ? "full" : paymentMethod,
    totalWithShipping,
    Number(partialAmountInput) || 0
  );

  const seedSplitCards = (amount: number) => {
    const cents = Math.max(100, Math.round(amount * 100));
    const first = Math.round(cents / 2);
    setCardInputs([(first / 100).toFixed(2), (Math.max(50, cents - first) / 100).toFixed(2)]);
  };

  // Take the customer to the first thing that stops them, instead of leaving
  // them at the top of a long page with only a toast.
  const scrollToProblem = useCallback((selector?: string) => {
    if (typeof window === "undefined") return;
    requestAnimationFrame(() => {
      const target =
        (selector ? document.querySelector<HTMLElement>(selector) : null) ||
        document.querySelector<HTMLElement>("[data-checkout-problem]");
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea")?.focus({ preventScroll: true });
    });
  }, []);

  const notifyProblem = useCallback(
    (message: string, selector?: string) => {
      toast.error(message);
      scrollToProblem(selector);
    },
    [scrollToProblem]
  );

  const handleCreateAccount = async () => {
    if (!guestEmail || !accountPassword || !guestName) { notifyProblem("Please fill in all account fields", "#checkout-account"); return false; }
    if (accountPassword.length < 6) { notifyProblem("Password must be at least 6 characters", "#checkout-account"); return false; }
    const birthdayIssue = birthdayProblem(accountBirthday);
    if (birthdayIssue) { notifyProblem(birthdayIssue, "#checkout-account"); return false; }
    // The phone is part of a complete profile, so an account needs it even when
    // nothing is installed.
    if (techContactPhone.replace(/\D/g, "").length !== 10) {
      notifyProblem("Enter the 10-digit phone number for your account", "#checkout-account");
      return false;
    }
    setCreatingAccount(true);
    try {
      const response = await withTimeout(
        fetch("/api/auth/checkout-signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: guestEmail,
            password: accountPassword,
            fullName: guestName,
            phone: techContactPhone,
            birthday: accountBirthday,
          }),
        }),
        20000,
        "Account creation timed out. Please check your connection and try again."
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.error) throw new Error(payload.error || "Failed to create account");

      const { data, error } = await withTimeout(
        supabase.auth.signInWithPassword({ email: guestEmail, password: accountPassword }),
        20000,
        "Sign-in timed out. Please check your connection and try again."
      );
      if (error) throw error;
      if (!data.user) throw new Error("Failed to sign in to the new account");

      if (data.session?.access_token) {
        await fetch("/api/auth/ensure-profile", {
          method: "POST",
          headers: { Authorization: `Bearer ${data.session.access_token}` },
        }).catch(() => null);
      }

      setUser(data.user);
      setLegalName(guestName);
      setPreferredName(guestName.split(' ')[0] || guestName);
      toast.success("Account created — your details will be saved!");
      return true;
    } catch (e: any) { notifyProblem(e.message || "Failed to create account", "#checkout-account"); return false; } finally { setCreatingAccount(false); }
  };

  const validateForm = async () => {
    await runValidation();
    if (Object.keys(validationErrors).length > 0) {
      const firstError = Object.values(validationErrors)[0];
      const problem = validationErrors.email || validationErrors.fullName
        ? "#checkout-contact"
        : validationErrors.phone
          ? "#checkout-account"
          : validationErrors.vehicle
            ? "#checkout-vehicle"
            : "#checkout-address";
      notifyProblem(firstError, problem);
      return false;
    }
    if (!guestEmail.trim() || !guestName.trim()) { notifyProblem("Please provide your name and email", "#checkout-contact"); return false; }
    if (!selectedAddress && (!newAddress.street || !newAddress.city || !newAddress.state || !newAddress.zip_code)) { notifyProblem("Please provide a complete address", "#checkout-address"); return false; }
    if (requiresVehicle && !selectedVehicle && (!newVehicle.make || !newVehicle.model || !newVehicle.year)) {
      notifyProblem(requiresInstallation ? "Please provide vehicle details for installation" : "Please provide the vehicle details needed for programming", "#checkout-vehicle");
      return false;
    }
    if (requiresInstallation) {
      if (!user && !accountPassword) { notifyProblem("Account required for installation - please create a password or sign in", "#checkout-account"); return false; }
      const accountName = legalName.trim() || guestName.trim();
      if (!accountName) { notifyProblem("Legal name is required for installation", "#checkout-account"); return false; }
      if (!(preferredName.trim() || accountName.split(/\s+/)[0])) { notifyProblem("Preferred name is required", "#checkout-account"); return false; }
      if (!techContactPhone.trim()) { notifyProblem("Contact phone is required for installation", "#checkout-account"); return false; }
      if (!selectedDate || !selectedTime) { notifyProblem("Please select a date and time for installation", "#checkout-schedule"); return false; }
      if (addressType === 'business' && !businessAuthorized) { notifyProblem("Please authorize the business installation", "#checkout-address"); return false; }
    }
    if (!agreedToTOS) { notifyProblem("Please read and accept the Terms of Service", "#checkout-tos"); return false; }
    return true;
  };

  const startCheckout = async (plan: "now" | "deposit" | "arrival" | "partial") => {
    if (cart.length === 0) return;
    if (requiresInstallation && !cardOnFileConsent) {
      notifyProblem("Authorize the card on file for the late-cancellation restocking fee to continue.", "#card-on-file-consent-box");
      return;
    }
    // What the selected plan charges today: the whole total, the 30% down
    // payment, the down payment plus arrival fee, or the amount typed in.
    const dueTodayCents = Math.round(
      planAmountDue(plan === "now" ? "full" : plan, totalWithShipping, Number(partialAmountInput) || 0) * 100
    );

    if (plan === "partial") {
      if (!Number.isFinite(dueTodayCents) || dueTodayCents < 50) { notifyProblem("Enter at least $0.50 to pay now", "#checkout-plan"); return; }
      if (dueTodayCents > Math.round(totalWithShipping * 100)) { notifyProblem(`Enter no more than $${totalWithShipping.toFixed(2)}`, "#checkout-plan"); return; }
      // Only a product-only order needs a profile to pay in parts: a scheduled
      // installation already requires an account, and every other checkout can
      // stay a guest flow with an emailed receipt.
      if (!requiresInstallation && !user && !accountPassword.trim()) {
        notifyProblem("Product orders need a profile to pay in parts. Add a password below or sign in first.", "#checkout-account");
        return;
      }
    }

    // One card per charge, so the cards have to add up to what is due today.
    let splitLegsRequest: number[] = [];
    if (splitAcrossCards) {
      const legs = cardInputs.map(value => Math.round(Number(value) * 100));
      if (legs.length < 2 || legs.some(value => !Number.isFinite(value) || value < 50)) {
        notifyProblem("Split across at least two cards, with $0.50 or more on each", "#checkout-plan"); return;
      }
      const legsTotal = legs.reduce((sum, value) => sum + value, 0);
      if (legsTotal !== dueTodayCents) {
        notifyProblem(`The card amounts add up to $${(legsTotal / 100).toFixed(2)}; they must total $${(dueTodayCents / 100).toFixed(2)}`, "#checkout-plan"); return;
      }
      splitLegsRequest = legs;
    }

    // A split charges the first card now and the remaining cards one at a
    // time; without a split the plan amount is taken in a single charge.
    const partialCents = splitLegsRequest.length > 0
      ? splitLegsRequest[0]
      : plan === "partial"
        ? dueTodayCents
        : null;
    // Create the account before validating the customer profile, because the
    // account supplies the legal/preferred name that used to be typed here.
    if (!user && (requiresInstallation || plan === "partial" || accountPassword.trim())) {
      if (!agreedToTOS) { notifyProblem("Please read and accept the Terms of Service first", "#checkout-tos"); return; }
      const success = await handleCreateAccount();
      if (!success) return;
    }

    const isValid = await validateForm();
    if (!isValid) return;

    if (taxQuote.status !== "done") {
      notifyProblem(
        taxQuote.status === "error"
          ? taxQuote.error || "We could not work out the tax for this address. Check the street, city, state and ZIP, then try again."
          : "We are still working out the tax. Please wait a moment and try again.",
        "#checkout-address"
      );
      return;
    }

    // No rate row covers this address, so there is no honest shipping price to
    // charge. Refuse the order instead of sending it through at $0.00.
    if (shippingUnavailable) {
      notifyProblem("We don't deliver to this address yet — choose another address or contact us.", "#checkout-address");
      return;
    }

    setIsLoading(true);
    setError(null);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);

    try {
      const { data: { session } } = await withTimeout(
        supabase.auth.getSession(),
        15000,
        "Could not restore your session. Please refresh the page and try again."
      );
      const currentUser = session?.user ?? user;
      let vehicleId = selectedVehicle?.id || null;
      let addressId = selectedAddress?.id || null;

      if (currentUser) {
        if (!addressId && newAddress.street) {
          const { data: aData, error: aErr } = await supabase
            .from("addresses")
            .insert({ ...newAddress, user_id: currentUser.id })
            .select()
            .single();
          if (aErr) throw aErr;
          addressId = aData.id;
        }

        if (requiresVehicle && !vehicleId && newVehicle.make) {
          const { data: vData, error: vErr } = await supabase
            .from("vehicles")
            .insert({ ...newVehicle, year: parseInt(newVehicle.year), user_id: currentUser.id })
            .select()
            .single();
          if (vErr) throw vErr;
          vehicleId = vData.id;
        }
      }

      const serviceId = cartInstallation?.id || null;

      const response = await fetch("/api/create-payment-intent", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          cartItems: cart
            .filter(item => item.id !== FREE_INSTALL_SERVICE_ID)
            .map(item => ({
              id: item.id,
              quantity: item.quantity,
              isService: Boolean(item.isService),
            })),
          shippingFee: calculateShippingFee(),
          shippingService: selectedShippingRate?.name,
          paymentPlan: plan === "partial" ? "full" : plan,
          promoCode: promo?.code || undefined,
          // A split charges the first card now; the remaining cards follow one at a time.
          partialAmount: partialCents !== null ? partialCents / 100 : undefined,
          install: {
            serviceId,
            vehicleId,
            vehicle: selectedVehicle
              ? { year: selectedVehicle.year, make: selectedVehicle.make, model: selectedVehicle.model }
              : newVehicle.make
                ? newVehicle
                : null,
            requiresProgramming: programmingItems.length > 0,
            addressId,
            bookingDate: requiresInstallation ? selectedDate?.toISOString() : null,
            scheduledTime: requiresInstallation ? selectedTime : null,
            customerLegalName: legalName || guestName,
            customerPreferredName: preferredName || (guestName ? guestName.split(" ")[0] : null),
            addressType,
            businessAuthorized,
            techContactPhone,
            guestEmail: guestEmail || currentUser?.email,
            guestName,
            shippingAddress: selectedAddress
              ? {
                  street: selectedAddress.street,
                  city: selectedAddress.city,
                  state: selectedAddress.state,
                  zip_code: selectedAddress.zip_code,
                }
              : newAddress,
            cardOnFileConsent: Boolean(requiresInstallation && cardOnFileConsent),
            cardOnFileConsentText: requiresInstallation ? CARD_ON_FILE_CONSENT_TEXT : null,
            cardOnFilePolicyVersion: CARD_ON_FILE_POLICY_VERSION,
          },
        }),
      });

      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || "Failed to initialize payment");

      setBookingId(data.bookingId);

      // Store credit covered the whole order: there is no card form to show,
      // the order is already paid and confirmed.
      if (data.paidByCredit) {
        setSplitLegs([]);
        setSplitIndex(0);
        setSplitPaidCents(0);
        setSplitResumeIndex(null);
        resetOrderDraft();
        const { data: sessionData } = await supabase.auth.getSession();
        setSuccessHasProfile(Boolean(sessionData.session?.user));
        setSuccessRemaining(0);
        setSuccessPlan(paymentMethod);
        setPaymentSuccess(true);
        clearCart();
        toast.success("Store credit applied. Your order is confirmed!");
        return;
      }

      setPayableAmount(Number(data.amount ?? totalWithShipping));

      // Keep the card split on screen so a failed card can be retried later.
      setSplitLegs(splitLegsRequest);
      setSplitIndex(0);
      setSplitPaidCents(0);
      setSplitResumeIndex(null);
      setSplitError(null);

      if ((plan === "deposit" || plan === "arrival") && splitLegsRequest.length === 0) {
        // Only the 30% deposit, or the 30% plus the $10 arrival fee, is due today.
        setFeePlan(plan);
        setDepositAmount(Number(data.amount));
        setArrivalFeeClientSecret(data.clientSecret);
        setShowArrivalFeePayment(true);
      } else {
        setClientSecret(data.clientSecret);
      }
    } catch (e) {
      const message = e instanceof DOMException && e.name === "AbortError"
        ? "Checkout timed out. Please check your connection and try again."
        : e instanceof Error ? e.message : "Failed to initialize payment";
      setError(message);
      notifyProblem(message);
    } finally {
      clearTimeout(timer);
      setIsLoading(false);
    }
  };

  // Back from "finish your account" with resume=payment: the profile is complete
  // now, so open the card form without asking the customer to fill the checkout
  // in again. The marker stops a reload from opening a second payment.
  const [autoResumeStarted, setAutoResumeStarted] = useState(false);
  useEffect(() => {
    if (autoResumeStarted) return;
    if (searchParams.get("resume") !== "payment") {
      try {
        sessionStorage.removeItem("checkout_resume_started");
      } catch {}
      return;
    }
    if (!hasLoadedCookies || !sessionChecked || !user) return;
    if (cart.length === 0) return;
    if (isLoading || creatingAccount || clientSecret || showArrivalFeePayment) return;
    if (taxQuote.status !== "done" || shippingUnavailable) return;

    setAutoResumeStarted(true);
    try {
      if (sessionStorage.getItem("checkout_resume_started") === "1") return;
      sessionStorage.setItem("checkout_resume_started", "1");
    } catch {}
    if (!agreedToTOS) return;
    void startCheckout(paymentMethod);
  }, [autoResumeStarted, searchParams, hasLoadedCookies, sessionChecked, user, cart.length, isLoading, creatingAccount, clientSecret, showArrivalFeePayment, taxQuote.status, shippingUnavailable, agreedToTOS, paymentMethod]);

  // A paid order keeps its contact and address for the next one, but not this
  // order's schedule, split cards or terms acceptance.
  const resetOrderDraft = () => {
    setSelectedDate(new Date());
    setSelectedTime(null);
    setSplitAcrossCards(false);
    setCardInputs(["", ""]);
    setPartialAmountInput("");
    setPromoInput("");
    setAgreedToTOS(false);
    setCardOnFileConsent(false);
    try {
      sessionStorage.removeItem("checkout_resume_draft");
      sessionStorage.removeItem("checkout_scroll_y");
    } catch {}
  };

  const handleArrivalFeeSuccess = async (paymentIntentId: string) => {
    const res = await fetch("/api/confirm-payment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentIntentId, bookingId }),
    });

    if (!res.ok) {
      toast.error("Payment succeeded but the order could not be confirmed. Please contact support.");
      return;
    }

    resetOrderDraft();
    const { data: sessionData } = await supabase.auth.getSession();
    setSuccessHasProfile(Boolean(sessionData.session?.user));
    setSuccessPlan(feePlan);
    setPaymentSuccess(true);
    clearCart();
    toast.success(
      feePlan === "arrival"
        ? "Down payment and arrival fee received! Your appointment is confirmed."
        : "Down payment received! Your appointment is confirmed."
    );
  };

  const handleArrivalFeeCancel = () => {
    setShowArrivalFeePayment(false);
    setArrivalFeeClientSecret(null);
  };

  /** Start the Stripe payment for one card of a split, after the first one. */
  const startSplitLeg = async (index: number, forBookingId: string | null) => {
    const cents = splitLegs[index];
    if (!forBookingId || !cents) return;
    setSplitIndex(index);
    setSplitResumeIndex(null);
    setSplitError(null);
    setSplitPreparing(true);
    setClientSecret(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch("/api/split-payment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ bookingId: forBookingId, amount: cents / 100, paymentNumber: index + 1 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.clientSecret) {
        throw new Error(data.error || "Could not start the next card's payment.");
      }
      setPayableAmount(Number(data.amount ?? cents / 100));
      setClientSecret(data.clientSecret);
    } catch (e) {
      // Leave the split progress up so this card can be retried without losing
      // the cards that already went through.
      setSplitError(e instanceof Error ? e.message : "Could not start the next card's payment.");
      setSplitResumeIndex(index);
    } finally {
      setSplitPreparing(false);
    }
  };

  const handlePaymentSuccess = async (paymentIntentId: string) => {
    const res = await fetch("/api/confirm-payment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentIntentId, bookingId }),
    });

    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      toast.error("Payment succeeded but the order could not be confirmed. Please contact support.");
      return;
    }

    // More cards left in the split: charge the next one and keep the progress up.
    if (splitLegs.length > 1 && splitIndex < splitLegs.length - 1) {
      const nextIndex = splitIndex + 1;
      setSplitPaidCents(previous => previous + splitLegs[splitIndex]);
      await startSplitLeg(nextIndex, bookingId ?? data.bookingId ?? null);
      return;
    }

    setSplitLegs([]);
    setSplitIndex(0);
    setSplitPaidCents(0);
    setSplitResumeIndex(null);
    resetOrderDraft();
    const { data: sessionData } = await supabase.auth.getSession();
    setSuccessHasProfile(Boolean(sessionData.session?.user));
    setSuccessRemaining(Number(data.remainingAmount ?? 0));
    setSuccessPlan(paymentMethod);
    setPaymentSuccess(true);
    clearCart();
    toast.success(
      data.isFullyPaid
        ? "Payment successful!"
        : `Payment received! $${Number(data.remainingAmount ?? 0).toFixed(2)} remains on your order.`
    );
  };

  const handleSignInSuccess = (userData: { user: any; profile: any; addresses: any[]; vehicles: any[] }) => {
    setUser(userData.user);
    setAddresses(userData.addresses);
    setVehicles(userData.vehicles);
    if (userData.addresses.length > 0) { setSelectedAddress(userData.addresses[0]); setNewAddress({ street: "", city: "", state: "", zip_code: "", label: "Home" }); }
    if (userData.vehicles.length > 0) { setSelectedVehicle(userData.vehicles[0]); setNewVehicle({ make: "", model: "", year: "", type: "Sedan" }); }
    if (userData.profile) { const accountName = userData.profile.full_name || userData.user.user_metadata?.full_name || ""; setLegalName(accountName); setPreferredName(accountName.split(' ')[0] || ""); setTechContactPhone(userData.profile.phone_number || ""); setGuestEmail(userData.user.email || ""); setGuestName(accountName); } else { setGuestEmail(userData.user.email || ""); setLegalName((previous) => previous || userData.user.user_metadata?.full_name || ""); }
  };

  const handleTermsAccept = () => { setAgreedToTOS(true); setShowTermsModal(false); toast.success("Terms accepted!"); };

  if (paymentSuccess) return <SuccessView withInstall={requiresInstallation} bookingId={bookingId || undefined} remainingAmount={successRemaining} downPaymentPlan={successPlan === "deposit" || successPlan === "arrival"} hasProfile={successHasProfile} />;

  if (totalItems === 0 && !paymentSuccess) return (
    <div className="container mx-auto px-4 py-24 text-center max-w-xl">
      <ShoppingCart className="h-16 w-16 text-foreground/20 mx-auto mb-6" />
      <h1 className="text-3xl font-black uppercase tracking-tight mb-4">Your Cart is Empty</h1>
      <p className="text-foreground/60 mb-8">Add some premium electronics to your cart to proceed with checkout.</p>
      <Button asChild className="blue-gradient text-white font-bold h-12 px-8"><Link href="/products">Browse Products</Link></Button>
    </div>
  );

  return (
    <>
      <div className="container mx-auto px-4 py-12 max-w-6xl">
        <AnimatePresence>
          {showSignInModal && <SignInModal isOpen={showSignInModal} onClose={() => setShowSignInModal(false)} onSuccess={handleSignInSuccess} />}
          {showTermsModal && <TermsModal isOpen={showTermsModal} onClose={() => setShowTermsModal(false)} onAccept={handleTermsAccept} includeFreeInstall={includeFreeInstall} />}
        </AnimatePresence>

        <Link href="/products" className="inline-flex items-center text-sm font-bold text-primary mb-8 hover:opacity-70 transition-opacity"><ArrowLeft className="h-4 w-4 mr-2" />Back to Products</Link>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12">
          <div className="space-y-8">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <h1 className="text-3xl font-black uppercase tracking-tight italic">Checkout</h1>
              <div className="bg-primary/20 text-primary px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest">{totalItems} Items</div>
            </div>

            <div className="space-y-4">
              <h2 className="text-xs font-black uppercase tracking-widest text-primary">Contact Information</h2>
              {user ? (
                <div className="p-4 rounded-xl bg-green-500/10 border border-green-500/20 flex items-center gap-3"><CheckCircle className="h-5 w-5 text-green-500" /><div><p className="font-bold text-sm">{user.email}</p><p className="text-[10px] text-foreground/60">Signed in</p></div></div>
              ) : (
                <div className="space-y-3" id="checkout-contact">
                    <div className="relative"><User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" /><Input placeholder="Full Name (First & Last) *" value={guestName} onChange={(e) => setGuestName(e.target.value)} className={`bg-white/5 border-white/10 h-12 pl-10 ${validationErrors.fullName ? 'border-red-500/50' : ''}`} /></div>
                    {validationErrors.fullName && <p className="text-[10px] text-red-400 font-bold">{validationErrors.fullName}</p>}
                    <div className="relative"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" /><Input type="email" placeholder="Email Address *" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} className={`bg-white/5 border-white/10 h-12 pl-10 ${validationErrors.email ? 'border-red-500/50' : ''}`} /></div>
                    {validationErrors.email && <p className="text-[10px] text-red-400 font-bold">{validationErrors.email}</p>}
                    <p className="text-[9px] text-foreground/40 font-bold uppercase tracking-widest">{requiresInstallation ? 'Account required for installation scheduling' : 'Checkout as guest or sign in'}</p>
                    <button onClick={() => setShowSignInModal(true)} className="flex items-center gap-2 text-[10px] text-primary font-bold uppercase tracking-widest hover:underline"><LogIn className="h-3 w-3" />Already have an account? Sign in</button>
                  </div>
                )}
              </div>

                {cartInstallation && (
                  <div className="p-6 rounded-2xl border-2 border-primary/50 bg-primary/5">
                    <div className="flex items-center gap-3 mb-2">
                      <Wrench className="h-6 w-6 text-primary" />
                      <div>
                        <h3 className="font-black uppercase text-sm">Install Package</h3>
                        <p className="text-[10px] text-foreground/60">{cartInstallation.name}</p>
                      </div>
                      <span className="ml-auto text-xl font-black text-primary">${cartInstallation.price.toLocaleString()}</span>
                    </div>
                    <p className="text-[9px] text-primary/80 font-bold uppercase tracking-wider">Package and installation are already selected. Finish the vehicle, location and schedule details below.</p>
                  </div>
                )}

              {!cartInstallation && (
                <div className="p-6 rounded-2xl border-2 border-white/10 bg-white/5 space-y-4">
                  <div>
                    <h3 className="font-black uppercase text-sm">How should we deploy this order?</h3>
                    <p className="text-[10px] text-foreground/60">Choose once here. Shipping and installation share the same checkout, account, payment and split-payment options.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setDeploymentChoice("shipping")}
                      className={`text-left rounded-2xl border-2 p-4 transition-all ${!requiresInstallation ? "border-primary bg-primary/10" : "border-white/10 bg-white/5 hover:border-white/30"}`}
                    >
                      <Truck className={`h-5 w-5 mb-2 ${!requiresInstallation ? "text-primary" : "text-foreground/40"}`} />
                      <span className="block text-xs font-black uppercase tracking-widest">Ship to my address</span>
                      <span className="mt-1 block text-[9px] font-bold uppercase tracking-wider text-foreground/45">
                        {shippingCarrier === "ups"
                          ? "UPS rate calculated from your address"
                          : shippingCarrier === "table"
                            ? "Shipping calculated from our rate table"
                            : "Shipping calculated from your address"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeploymentChoice("install")}
                      className={`text-left rounded-2xl border-2 p-4 transition-all ${requiresInstallation ? "border-green-500/50 bg-green-500/10" : "border-white/10 bg-white/5 hover:border-white/30"}`}
                    >
                      <Wrench className={`h-5 w-5 mb-2 ${requiresInstallation ? "text-green-400" : "text-foreground/40"}`} />
                      <span className="block text-xs font-black uppercase tracking-widest">Free installation with purchase</span>
                      <span className="mt-1 block text-[9px] font-bold uppercase tracking-wider text-foreground/45">No shipping. We bring the products to your appointment.</span>
                    </button>
                  </div>
                  {requiresInstallation ? (
                    <div className="p-3 rounded-xl bg-green-500/10 border border-green-500/20 flex items-start gap-2"><Wrench className="h-4 w-4 text-green-400 shrink-0 mt-0.5" /><p className="text-[9px] text-green-400 font-bold uppercase tracking-wider">Free installation selected. Add your vehicle, location and appointment below; shipping is removed automatically.</p></div>
                  ) : (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20"><p className="text-[9px] text-amber-400/80 font-bold uppercase tracking-wider"><AlertCircle className="h-3 w-3 inline mr-1" />If you need installation later, a separate service fee will apply.</p></div>
                  )}
                </div>
              )}

              {!cartInstallation && brokenPackageIds.length > 0 && (
                <div className="p-6 rounded-2xl border-2 border-primary/30 bg-primary/5">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                      <Wrench className="h-6 w-6 text-primary" />
                      <div>
                        <h3 className="font-black uppercase text-sm">Installation Package</h3>
                        <p className="text-[10px] text-foreground/60">These items came from a package. Reinstall it to keep the bundle price and included installation.</p>
                      </div>
                    </div>
                    <button onClick={handleAddFreeInstall} className="shrink-0 px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all bg-primary text-primary-foreground hover:bg-primary/90">Reinstall Package</button>
                  </div>
                </div>
              )}

              {!user && (
              <motion.div id="checkout-account" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="p-6 rounded-2xl border-2 border-primary/50 bg-primary/5">
                <div className="flex items-center justify-between mb-4 gap-3">
                  <div className="flex items-center gap-3"><UserPlus className="h-6 w-6 text-primary" /><div><h3 className="font-black uppercase text-sm">Create your customer account</h3><p className="text-[10px] text-foreground/60">{requiresInstallation ? "Required for installation scheduling & tracking" : "Optional — save vehicles, addresses and payments"}</p></div></div>
                  <button onClick={() => setShowSignInModal(true)} className="flex shrink-0 items-center gap-2 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 transition-all text-[9px] font-black uppercase tracking-widest"><LogIn className="h-3 w-3" />Sign In</button>
                </div>
                <div className="space-y-3">
                  <div className="relative"><Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" /><Input placeholder={requiresInstallation ? "Phone for the technician (10 digits) *" : "Phone (10 digits) * — needed for your account"} value={techContactPhone} onChange={(e) => setTechContactPhone(e.target.value)} className="bg-white/5 border-white/10 h-12 pl-10" /></div>
                  <div className="space-y-2">
                    <Input type="date" max={new Date().toISOString().slice(0, 10)} aria-label="Birthday" value={accountBirthday} onChange={(e) => setAccountBirthday(e.target.value)} className="bg-white/5 border-white/10 h-12" />
                    <p className="text-[8px] font-bold uppercase tracking-widest text-foreground/40">Birthday (needed to finish your account) * — used for the birthday gift, never sold.</p>
                  </div>
                  <div className="relative"><Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" /><Input type={showPassword ? "text" : "password"} placeholder={requiresInstallation ? "Create Password (min 6 chars) *" : "Create Password (optional)"} value={accountPassword} onChange={(e) => setAccountPassword(e.target.value)} className="bg-white/5 border-white/10 h-12 pl-10 pr-10" /><button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-foreground/40 hover:text-foreground/60">{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div>
                  <p className="text-[8px] text-foreground/40 font-bold uppercase tracking-widest">Your account saves your vehicles, service addresses, payment methods and receipts. Every order gets an emailed receipt, so a profile is optional — it is only required to schedule an installation or to pay a product order in parts. {!requiresInstallation && "Leave the password blank to check out as a guest."}</p>
                  {requiresInstallation && (
                    <p className="text-[8px] text-amber-400/80 font-bold uppercase tracking-widest leading-relaxed">
                      Cash-in-person installations are arranged directly with our team. Online installation checkout requires an account so we can schedule, track and warranty the work.
                    </p>
                  )}
                  <div className="flex items-center gap-3 pt-1"><span className="h-px flex-1 bg-white/10" /><span className="text-[8px] font-black uppercase tracking-widest text-foreground/30">or</span><span className="h-px flex-1 bg-white/10" /></div>
                  <GoogleAuthButton
                    next={typeof window !== "undefined"
                      ? `${window.location.pathname}${window.location.search}${window.location.search ? "&" : "?"}resume=payment`
                      : "/checkout/cart?resume=payment"}
                    label="Continue with Google"
                  />
                </div>
              </motion.div>
            )}

              {requiresInstallation && (
                <div className="space-y-4">
                  <h2 className="text-xs font-black uppercase tracking-widest text-primary">Customer Profile</h2>
                  {user ? (
                    <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-bold">{legalName || user.user_metadata?.full_name || user.email}</p>
                          <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/50">{user.email}</p>
                        </div>
                        <Link href="/dashboard/profile" className="shrink-0 text-[9px] font-black uppercase tracking-widest text-primary hover:underline">
                          Manage account
                        </Link>
                      </div>
                      <div className="relative"><Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/40" /><Input placeholder="Installation contact phone *" value={techContactPhone} onChange={(e) => setTechContactPhone(e.target.value)} onBlur={async (e) => { const digits = e.target.value.replace(/\D/g, ""); if (user && digits.length === 10) { const { error } = await supabase.from("profiles").update({ phone_number: digits }).eq("id", user.id); if (error) console.error("Could not save phone to profile:", error); } }} className={`bg-white/5 border-white/10 h-12 pl-10 ${validationErrors.phone ? 'border-red-500/50' : ''}`} /></div>
                      {validationErrors.phone && <p className="text-[10px] text-red-400 font-bold">{validationErrors.phone}</p>}
                      <p className="text-[8px] font-bold uppercase tracking-widest text-foreground/35">The number the technician will call. Saved to your account.</p>
                    </div>
                  ) : (
                    <p className="rounded-xl border border-white/10 bg-white/5 p-4 text-[10px] font-bold uppercase tracking-widest leading-relaxed text-foreground/45">
                      Complete the account form above to continue. Your name, email and phone become your customer profile.
                    </p>
                  )}
                </div>
              )}

              {requiresVehicle && (
                <div className="space-y-4" id="checkout-vehicle" data-checkout-problem={validationErrors.vehicle ? "true" : undefined}>
                  <h2 className="text-xs font-black uppercase tracking-widest text-primary">Vehicle Details</h2>
                  {!requiresInstallation && (
                    <p className="text-[10px] text-foreground/60 leading-relaxed">
                      This order includes vehicle-specific parts or needs programming. Choose the vehicle it is going in so we send and flash the right parts.
                    </p>
                  )}
                  <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-primary" />
                      <h3 className="text-[10px] font-black uppercase tracking-widest text-primary">AI Vehicle Finder</h3>
                    </div>
                    <p className="text-[9px] text-foreground/50 leading-relaxed">
                      Type a make and model, e.g. &quot;ford ram&quot; or &quot;toyota tacoma&quot;. Suggestions prioritize vehicles that fit the harness in your cart.
                    </p>
                    <Input
                      placeholder='Type a vehicle, e.g. "ford ram"'
                      value={vehicleQuery}
                      onChange={(e) => setVehicleQuery(e.target.value)}
                      className="bg-white/5 border-white/10 h-11"
                    />
                    {vehicleSuggestions.length > 0 && (
                      <div className="space-y-2">
                        {vehicleSuggestions.map((suggestion) => {
                          const key = `${suggestion.make}-${suggestion.model}`;
                          const badge =
                            suggestion.fitment === "fits"
                              ? { text: suggestion.fitmentLabel ? "Fits harness" : "Fits", className: "bg-green-500/15 text-green-400 border-green-500/30" }
                              : suggestion.fitment === "mismatch"
                                ? { text: "Check fit", className: "bg-amber-500/15 text-amber-400 border-amber-500/30" }
                                : { text: "Use", className: "bg-white/10 text-foreground/60 border-white/10" };
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => applyVehicleSuggestion(suggestion)}
                              className="w-full flex items-center justify-between gap-3 p-3 rounded-xl border border-white/10 bg-white/5 hover:border-primary/40 transition-all text-left"
                            >
                              <div>
                                <p className="font-bold text-sm">{suggestion.year} {suggestion.make} {suggestion.model}</p>
                                <p className="text-[9px] uppercase tracking-widest text-foreground/50">{suggestion.type}</p>
                              </div>
                              <span className={`shrink-0 px-2 py-1 rounded-lg border text-[8px] font-black uppercase tracking-widest ${badge.className}`}>
                                {badge.text}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {vehicleQuery.trim().length >= 2 && vehicleSuggestions.length === 0 && (
                      <p className="text-[9px] text-foreground/40">No match yet — try make and model, like &quot;Toyota Tacoma&quot;.</p>
                    )}
                  </div>

                  {vehicles.length > 0 && (
                    <div className="grid grid-cols-1 gap-2">
                      {vehicles.map((v) => (
                        <div key={v.id} onClick={() => { setSelectedVehicle(v); setNewVehicle({ make: "", model: "", year: "", type: "Sedan" }); }} className={`cursor-pointer rounded-xl border-2 p-3 transition-all ${selectedVehicle?.id === v.id ? "border-primary bg-primary/5" : "border-white/5 hover:border-white/20"}`}>
                          <p className="font-bold text-sm">{v.year} {v.make} {v.model}</p><p className="text-[10px] text-foreground/60">{v.type}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <button onClick={() => setSelectedVehicle(null)} className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 border-dashed transition-all ${!selectedVehicle ? "border-primary bg-primary/5 text-primary" : "border-white/10 text-foreground/40 hover:border-white/30"}`}><Plus className="h-4 w-4" /><span className="text-[10px] font-black uppercase tracking-widest">New Vehicle</span></button>
                  {!selectedVehicle && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <Input placeholder="Make (e.g. Toyota)" value={newVehicle.make} onChange={(e) => setNewVehicle({...newVehicle, make: e.target.value})} className={`bg-white/5 border-white/10 h-10 ${validationErrors.vehicle ? 'border-red-500/50' : ''}`} />
                          <Input placeholder="Model (e.g. Camry)" value={newVehicle.model} onChange={(e) => { const model = e.target.value; const detectedType = detectVehicleType(model); setNewVehicle({...newVehicle, model, type: detectedType}); }} className={`bg-white/5 border-white/10 h-10 ${validationErrors.vehicle ? 'border-red-500/50' : ''}`} />
                        <Input placeholder="Year (e.g. 2024)" value={newVehicle.year} onChange={(e) => setNewVehicle({...newVehicle, year: e.target.value})} className="bg-white/5 border-white/10 h-10" />
                        <select value={newVehicle.type} onChange={(e) => setNewVehicle({...newVehicle, type: e.target.value})} className="h-10 rounded-md border border-white/10 bg-white/5 px-3 text-sm">
                          <option value="Sedan">Sedan</option>
                          <option value="SUV">SUV</option>
                          <option value="Truck">Truck</option>
                          <option value="Coupe">Coupe</option>
                          <option value="Motorcycle">Motorcycle</option>
                          <option value="Van">Van</option>
                          <option value="Marine">Marine/Boat</option>
                        </select>
                      </div>
                      {validationErrors.vehicle && <p className="text-[10px] text-red-400 font-bold">{validationErrors.vehicle}</p>}
                      {newVehicle.type && (
                        <div className="flex items-center gap-2 text-[9px] text-foreground/50 font-bold uppercase tracking-widest">
                          {newVehicle.type === 'Motorcycle' && <><Bike className="h-3 w-3 text-primary" />Motorcycle detected</>}
                          {newVehicle.type === 'Marine' && <><Anchor className="h-3 w-3 text-primary" />Marine vessel detected</>}
                          {!['Motorcycle', 'Marine'].includes(newVehicle.type) && <><CheckCircle className="h-3 w-3 text-green-500" />Type: {newVehicle.type}</>}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {requiresInstallation && (
                <div className="space-y-4">
                  <h2 id="checkout-schedule" className="text-xs font-black uppercase tracking-widest text-primary">Installation Schedule</h2>
                    <CalendarComponent 
                      mode="single" 
                      selected={selectedDate} 
                      onSelect={setSelectedDate} 
                      disabled={(date) => { const today = new Date(); today.setHours(0,0,0,0); return date < today; }} 
                      className="rounded-2xl border border-white/5 bg-white/5" 
                    />
                  {selectedDate && (
                    <div className="space-y-2">
                      <h3 className="text-[10px] font-black uppercase tracking-widest text-foreground/60">Available Windows</h3>
                      {fetchingAvailability ? <div className="flex items-center gap-2 text-sm text-foreground/40"><Loader2 className="h-4 w-4 animate-spin" />Checking...</div> : (
                        <div className="grid grid-cols-1 gap-2 max-h-40 overflow-y-auto">
                          {availableSlots.map((slot) => (
                            <button key={slot.time} disabled={!slot.available} onClick={() => setSelectedTime(slot.time)} className={`flex items-center justify-between p-3 rounded-xl border-2 transition-all ${selectedTime === slot.time ? "border-primary bg-primary/10 text-primary" : !slot.available ? "border-white/5 bg-white/5 text-foreground/20 cursor-not-allowed opacity-50" : "border-white/5 hover:border-white/20 text-foreground/60"}`}>
                              <span className="font-bold text-sm">{slot.time}</span>
                              {!slot.available ? <span className="text-[10px] uppercase font-black tracking-widest opacity-50">Unavailable</span> : <div className={`h-2 w-2 rounded-full ${selectedTime === slot.time ? "bg-primary" : "bg-green-500"}`} />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

            <div className="space-y-4">
              <h2 className="text-xs font-black uppercase tracking-widest text-primary">Location Type</h2>
              <div className="grid grid-cols-2 gap-4">
                <button onClick={() => setAddressType("residential")} className={`flex flex-col items-center justify-center p-4 rounded-2xl border-2 transition-all gap-2 ${addressType === "residential" ? "border-primary bg-primary/10" : "border-white/5 bg-white/5"}`}><Home className="h-6 w-6" /><span className="text-[10px] font-black uppercase tracking-widest">Residential</span></button>
                <button onClick={() => setAddressType("business")} className={`flex flex-col items-center justify-center p-4 rounded-2xl border-2 transition-all gap-2 ${addressType === "business" ? "border-primary bg-primary/10" : "border-white/5 bg-white/5"}`}><Building2 className="h-6 w-6" /><span className="text-[10px] font-black uppercase tracking-widest">Business</span></button>
              </div>
              {addressType === 'business' && (
                <div className="p-4 rounded-xl bg-primary/5 border border-primary/20 space-y-3">
                  <div className="flex items-start gap-3"><AlertTriangle className="h-5 w-5 text-primary shrink-0" /><p className="text-[9px] font-bold uppercase leading-relaxed text-foreground/60">By selecting a business location, you acknowledge that conditions are appropriate for automotive installation and assume full responsibility.</p></div>
                  <div className="flex items-center gap-2"><input type="checkbox" id="business-auth" checked={businessAuthorized} onChange={(e) => setBusinessAuthorized(e.target.checked)} className="h-4 w-4 rounded border-white/10 bg-white/5 text-primary focus:ring-primary" /><label htmlFor="business-auth" className="text-[10px] font-black uppercase tracking-widest text-primary cursor-pointer">I assume legal responsibility</label></div>
                </div>
              )}
            </div>

            <div className="space-y-4" id="checkout-address" data-checkout-problem={validationErrors.address || taxQuote.status === "error" ? "true" : undefined}>
              <h2 className="text-xs font-black uppercase tracking-widest text-primary">{includeFreeInstall ? 'Installation Address' : 'Shipping Address'}</h2>
              {addresses.length > 0 && (
                <div className="grid grid-cols-1 gap-2">
                  {addresses.map((a) => (
                    <div key={a.id} onClick={() => { setSelectedAddress(a); setNewAddress({ street: "", city: "", state: "", zip_code: "", label: "Home" }); }} className={`cursor-pointer rounded-xl border-2 p-4 transition-all ${selectedAddress?.id === a.id ? "border-primary bg-primary/5" : "border-white/5 hover:border-white/20"}`}>
                      <div className="flex items-center justify-between"><div><p className="font-bold text-sm">{a.street}</p><p className="text-[10px] text-foreground/60 uppercase font-bold">{a.city}, {a.state} {a.zip_code}</p></div>{selectedAddress?.id === a.id && <CheckCircle className="h-4 w-4 text-primary" />}</div>
                    </div>
                  ))}
                </div>
              )}
              <button onClick={() => setSelectedAddress(null)} className={`w-full flex items-center gap-3 p-4 rounded-xl border-2 border-dashed transition-all ${!selectedAddress ? "border-primary bg-primary/5 text-primary" : "border-white/10 text-foreground/40 hover:border-white/30"}`}><Plus className="h-4 w-4" /><span className="text-[10px] font-black uppercase tracking-widest">Use New Address</span></button>
              {!selectedAddress && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-3 pt-2">
                  <Input placeholder="Street Address (with number)" value={newAddress.street} onChange={(e) => setNewAddress({...newAddress, street: e.target.value})} className={`bg-white/5 border-white/10 h-12 ${validationErrors.address ? 'border-red-500/50' : ''}`} />
                  <div className="grid grid-cols-2 gap-2">
                    <Input placeholder="City" value={newAddress.city} onChange={(e) => setNewAddress({...newAddress, city: e.target.value})} className="bg-white/5 border-white/10 h-12" />
                    <Input placeholder="State (e.g. CO)" value={newAddress.state} onChange={(e) => setNewAddress({...newAddress, state: e.target.value})} className={`bg-white/5 border-white/10 h-12 ${validationErrors.address ? 'border-red-500/50' : ''}`} />
                  </div>
                  <Input placeholder="Zip Code (e.g. 80202)" value={newAddress.zip_code} onChange={(e) => setNewAddress({...newAddress, zip_code: e.target.value})} className={`bg-white/5 border-white/10 h-12 ${validationErrors.address ? 'border-red-500/50' : ''}`} />
                  {validationErrors.address && <p className="text-[10px] text-red-400 font-bold">{validationErrors.address}</p>}
                </motion.div>
              )}
            </div>

              <div className="space-y-4">
                <h2 className="text-xs font-black uppercase tracking-widest text-primary">Cart Items</h2>
                <div className="space-y-3 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
                  {cart.filter(item => !item.isService).map((item) => (
                    <div key={item.id} className="flex gap-4 p-4 rounded-2xl bg-white/5 border border-white/5 group hover:border-white/20 transition-all">
                      <div className="h-16 w-16 relative rounded-xl overflow-hidden shrink-0"><Image src={item.image_url} alt={item.name} fill className="object-cover" /></div>
                      <div className="flex-1 flex flex-col justify-center">
                        <div className="flex justify-between items-start">
                          <h3 className="font-bold text-sm italic">{item.name}</h3>
                          <span className="font-black text-primary text-sm">${(item.price * item.quantity).toFixed(2)}</span>
                        </div>
                        {includeFreeInstall && (
                          <div className="flex items-center gap-2 mt-1">
                            <Wrench className="h-3 w-3 text-green-400" />
                            <span className="text-[9px] text-green-400 font-bold uppercase tracking-widest">Installation Included</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between mt-2">
                          <div className="flex items-center gap-2">
                            <button onClick={() => updateQuantity(item.id, Math.max(1, item.quantity - 1))} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition-colors"><Minus className="h-3 w-3" /></button>
                            <span className="text-sm font-bold w-8 text-center">{item.quantity}</span>
                            <button onClick={() => updateQuantity(item.id, item.quantity + 1)} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 transition-colors"><Plus className="h-3 w-3" /></button>
                          </div>
                          <button onClick={() => removeFromCart(item.id)} className="p-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                    </div>
                  ))}
                  {cart.filter(item => item.isService && item.id !== FREE_INSTALL_SERVICE_ID).map((item) => (
                    <div key={item.id} className="flex gap-4 p-4 rounded-2xl bg-primary/5 border border-primary/20 group hover:border-primary/40 transition-all">
                      <div className="h-16 w-16 relative rounded-xl overflow-hidden shrink-0 bg-primary/20 flex items-center justify-center"><Wrench className="h-8 w-8 text-primary" /></div>
                      <div className="flex-1 flex flex-col justify-center">
                        <div className="flex justify-between items-start">
                          <div>
                            <span className="text-[8px] text-primary font-black uppercase tracking-widest">Install Package</span>
                            <h3 className="font-bold text-sm italic">{item.name}</h3>
                          </div>
                          <span className="font-black text-primary text-sm">${item.price.toFixed(2)}</span>
                        </div>
                        <div className="flex items-center justify-end mt-2">
                          <button onClick={() => removeFromCart(item.id)} className="p-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-6 rounded-2xl bg-primary/5 border border-primary/20">
                  <div className="space-y-2">
                    <h3 className="text-[10px] font-black uppercase tracking-widest text-primary mb-3 flex items-center gap-2"><FileText className="h-3 w-3" />Order Summary</h3>
                    
                    <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
                      {cart.filter(item => item.id !== FREE_INSTALL_SERVICE_ID).map((item) => {
                        const expandedLines = [];
                        for (let i = 0; i < item.quantity; i++) {
                          expandedLines.push(
                            <div key={`${item.id}-${i}`} className="space-y-1 pb-2 border-b border-white/5 last:border-0 last:pb-0">
                              <div className="flex justify-between text-[10px] font-bold text-foreground/60">
                                <span className="truncate max-w-[180px] flex items-center gap-2">
                                  {item.isService ? <Wrench className="h-3 w-3 text-primary" /> : <div className="h-1 w-1 rounded-full bg-foreground/30" />}
                                  {item.name}
                                </span>
                                <span>${Number(item.price).toFixed(2)}</span>
                              </div>

                            </div>
                          );
                        }
                        return expandedLines;
                      })}
                    </div>
                    
                    <div className="border-t border-white/10 pt-2 mt-4 space-y-1">
                      <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
                        <span>Products Subtotal</span>
                        <span>${getProductsSubtotal().toFixed(2)}</span>
                      </div>
                      {getInstallPackagesSubtotal() > 0 && (
                        <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
                          <span>Install Packages</span>
                          <span>${getInstallPackagesSubtotal().toFixed(2)}</span>
                        </div>
                      )}
                      {requiresInstallation && (
                        <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
                          <span>Installation Labor</span>
                          <span className="text-green-400">Included</span>
                        </div>
                      )}
                      {requiresInstallation ? (
                        <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-green-400">
                          <span>Shipping (Tech Delivery)</span>
                          <span>$0.00</span>
                        </div>
                      ) : getProductsSubtotal() > 0 ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
                            <span className="flex items-center gap-2">
                              Shipping Method
                              {/* The quote names its carrier; never let the page imply UPS
                                  when the in-house rate table priced this order. */}
                              {shippingCarrier && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[8px] tracking-wider ${
                                    shippingCarrier === "ups"
                                      ? "border-primary/40 text-primary/80"
                                      : "border-amber-400/40 text-amber-300/80"
                                  }`}
                                >
                                  {shippingCarrier === "ups" ? "UPS" : "In-house rate table"}
                                </span>
                              )}
                            </span>
                            {shippingQuoteState === "loading" && <Loader2 className="h-3 w-3 animate-spin" />}
                          </div>
                          {upsRates.length > 0 ? (
                            <div className="space-y-1.5">
                              {upsRates.map((rate) => (
                                <button
                                  key={rate.code}
                                  type="button"
                                  onClick={() => setSelectedRateCode(rate.code)}
                                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl border text-left transition-all ${
                                    selectedRateCode === rate.code
                                      ? "border-primary/60 bg-primary/10"
                                      : "border-white/5 bg-white/5 hover:border-white/20"
                                  }`}
                                >
                                  <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest">
                                    <span className={`h-2 w-2 rounded-full ${selectedRateCode === rate.code ? "bg-primary" : "bg-white/20"}`} />
                                    {rate.name}
                                    {rate.transitDays ? (
                                      <span className="text-foreground/40 font-bold">{rate.transitDays} day{rate.transitDays > 1 ? "s" : ""}</span>
                                    ) : null}
                                  </span>
                                  <span className="text-[10px] font-black text-primary">${Number(rate.amount).toFixed(2)}</span>
                                </button>
                              ))}
                            </div>
                          ) : shippingUnavailable ? (
                            <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-red-400">
                              <span>Delivery unavailable</span>
                              <span>—</span>
                            </div>
                          ) : (
                            <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
                              <span>{shippingQuoteState === "loading" ? "Calculating rates..." : "Standard Shipping"}</span>
                              <span className="text-primary">${getShippingBaseFee().toFixed(2)}</span>
                            </div>
                          )}
                          <div className="flex justify-between text-[8px] font-bold uppercase tracking-widest text-foreground/30 px-1 italic">
                            <span>
                              {shippingCarrier === "ups"
                                ? "Live UPS rates"
                                : shippingCarrier === "table"
                                  ? "In-house rate table — UPS not configured"
                                  : "Estimated shipping"} · {addressType} address
                              {(selectedAddress?.state || newAddress.state) && ` in ${selectedAddress?.state || newAddress.state}`}
                            </span>
                          </div>
                          {shippingWarning && (
                            <p
                              role="status"
                              className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2 py-1.5 text-[9px] font-bold uppercase tracking-widest text-amber-300"
                            >
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{shippingWarning}</span>
                            </p>
                          )}
                        </div>
                      ) : null}
                      {taxQuote.retailDeliveryFee > 0 && (
                        <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
                          <span>Colorado Retail Delivery Fee</span>
                          <span>${taxQuote.retailDeliveryFee.toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
                        <span>
                          Sales Tax
                          {taxQuote.status === "done" && taxQuote.source === "fallback" && taxQuote.ratePercent
                            ? ` (${taxQuote.ratePercent}% rate)`
                            : ""}
                        </span>
                        <span>
                          {taxQuote.status === "loading"
                            ? "Calculating..."
                            : taxQuote.status === "error"
                              ? "Unavailable"
                              : taxQuote.status === "idle"
                                ? "Add address"
                                : `$${taxQuote.salesTax.toFixed(2)}`}
                        </span>
                      </div>
                      {taxQuote.status === "error" && taxQuote.error && (
                        <div className="px-1 space-y-1">
                          <p className="text-[8px] font-bold uppercase tracking-widest text-amber-400/80">{taxQuote.error}</p>
                          <button
                            type="button"
                            onClick={() => setTaxRetry((count) => count + 1)}
                            className="text-[9px] font-black uppercase tracking-widest text-primary hover:underline"
                          >
                            Try tax again
                          </button>
                        </div>
                      )}
                      {requiresInstallation && paymentMethod === 'deposit' && (
                        <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-primary">
                          <span>30% Down Payment (due today)</span>
                          <span>${depositPreview.toFixed(2)}</span>
                        </div>
                      )}
                      {requiresInstallation && paymentMethod === 'arrival' && (
                        <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-amber-400">
                          <span>Arrival Fee (due today, separate charge)</span>
                          <span>${ARRIVAL_FEE.toFixed(2)}</span>
                        </div>
                      )}
                    </div>
                    
                    <div className="pt-3 border-t border-white/10 mt-3 space-y-2">
                      <label className="text-[10px] font-black uppercase tracking-widest text-foreground/40">Promo code</label>
                      <div className="flex gap-2">
                        <Input
                          value={promoInput}
                          onChange={(event) => setPromoInput(event.target.value.toUpperCase())}
                          placeholder="BDAY-2026-XXXXXX"
                          className="h-10 border-white/10 bg-white/5 text-xs font-bold uppercase tracking-widest"
                        />
                        {promo ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => { setPromo(null); setPromoInput(""); setPromoError(null); }}
                            className="h-10 shrink-0 border-white/10 px-4 text-[10px] font-black uppercase tracking-widest"
                          >
                            Remove
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            onClick={() => void applyPromo()}
                            disabled={promoBusy || !promoInput.trim()}
                            className="h-10 shrink-0 px-4 text-[10px] font-black uppercase tracking-widest"
                          >
                            {promoBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Apply"}
                          </Button>
                        )}
                      </div>
                      {promoError && (
                        <p className="text-[9px] font-bold uppercase tracking-widest text-amber-400/80">{promoError}</p>
                      )}
                    </div>

                    {promo && (
                      <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-green-400">
                        <span>Promo {promo.code}</span>
                        <span>-${promoDiscount.toFixed(2)}</span>
                      </div>
                    )}

                    <div className="pt-4 border-t border-white/10 flex justify-between items-end">
                      <span className="text-sm font-black uppercase tracking-widest italic">Grand Total</span>
                      <span className="text-4xl font-black text-primary italic leading-none">${totalWithShipping.toFixed(2)}</span>
                    </div>
                  </div>
                </div>
            </div>

            <div className="glass-card p-8 rounded-3xl border border-white/10 h-fit sticky top-24">
              <div className="mb-8">
                <h2 className="text-2xl font-black uppercase tracking-tight mb-2">Secure Checkout</h2>
                <p className="text-sm text-foreground/60">{requiresInstallation ? (cartInstallation ? 'Products + Install Package' : 'Products + Free Installation') : user ? 'Product Order' : 'Guest Checkout'}</p>
              </div>

                <AnimatePresence mode="wait">
                  {isLoading || creatingAccount ? (
                    <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col items-center justify-center py-16"><Loader2 className="h-10 w-10 animate-spin text-primary mb-4" /><p className="text-sm text-foreground/60">{creatingAccount ? 'Creating account...' : 'Preparing checkout...'}</p></motion.div>
                  ) : error ? (
                    <motion.div key="error" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-6"><div data-checkout-problem="true" className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-3"><AlertCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" /><p className="text-sm text-red-400 font-medium">{error}</p></div><Button onClick={() => startCheckout(paymentMethod)} className="w-full blue-gradient text-white font-bold h-12">Try Again</Button></motion.div>
                  ) : showArrivalFeePayment && arrivalFeeClientSecret ? (
                    <motion.div key="arrival-fee-payment" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-6">
                      <div className="p-6 rounded-2xl bg-amber-500/5 border border-amber-500/20">
                        <div className="flex items-center gap-3 mb-4">
                          <CreditCard className="h-5 w-5 text-amber-400" />
                          <div>
                            <h4 className="text-sm font-black uppercase tracking-tight">{feePlan === "arrival" ? "30% Down + Arrival Fee" : "30% Down Payment"}</h4>
                            <p className="text-[10px] text-foreground/40 uppercase font-bold">${depositAmount.toFixed(2)} Required to {feePlan === "arrival" ? "Reserve" : "Schedule"}</p>
                          </div>
                        </div>
                        
                        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 mb-6">
                          <p className="text-[9px] text-amber-400 font-bold uppercase tracking-wider leading-relaxed">
                            {feePlan === "arrival"
                              ? `Today you pay $${depositPreview.toFixed(2)} (the 30% down payment) plus the $${ARRIVAL_FEE.toFixed(2)} arrival convenience fee. The fee is not credited toward your total, and the remaining $${(totalWithShipping - depositPreview).toFixed(2)} is due upon the technician's arrival before work begins.`
                              : `This ${depositAmount.toFixed(2)} down payment (30%) secures your appointment. The remaining balance of ${(totalWithShipping - depositAmount).toFixed(2)} will be due upon the technician's arrival before work begins.`}
                          </p>
                        </div>

                        <Elements stripe={stripePromise} options={{ clientSecret: arrivalFeeClientSecret, appearance: { theme: "night", variables: { colorPrimary: "#f59e0b", colorBackground: "#1a1a1a", colorText: "#ffffff", borderRadius: "12px" } } }}>
                          <ArrivalFeeForm clientSecret={arrivalFeeClientSecret} amount={depositAmount} onSuccess={handleArrivalFeeSuccess} onCancel={handleArrivalFeeCancel} />
                        </Elements>
                      </div>
                    </motion.div>
                  ) : splitLegs.length > 1 && (splitPreparing || splitResumeIndex !== null) ? (
                    <motion.div key="split-progress" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
                      <SplitPaymentProgress
                        legs={splitLegs}
                        currentIndex={splitResumeIndex ?? splitIndex}
                        paidCents={splitPaidCents}
                        failed={!splitPreparing && splitResumeIndex !== null}
                      />
                      {splitPreparing ? (
                        <div className="flex items-center justify-center gap-3 py-6 text-sm text-foreground/60">
                          <Loader2 className="h-5 w-5 animate-spin text-primary" />
                          Preparing Card {splitIndex + 1}...
                        </div>
                      ) : (
                        <>
                          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-3">
                            <AlertCircle className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
                            <p className="text-sm text-red-400 font-medium">
                              {splitError || `Card ${splitResumeIndex !== null ? splitResumeIndex + 1 : splitIndex + 1} could not be charged.`} The cards you already paid are kept, so you can simply retry the remaining card.
                            </p>
                          </div>
                          <Button
                            onClick={() => startSplitLeg(splitResumeIndex as number, bookingId)}
                            className="w-full blue-gradient text-white font-black h-14 uppercase tracking-widest"
                          >
                            <CreditCard className="mr-2 h-5 w-5" />
                            Retry Card {(splitResumeIndex as number) + 1} for ${(splitLegs[splitResumeIndex as number] / 100).toFixed(2)}
                          </Button>
                          {bookingId ? (
                            <Button asChild variant="outline" className="w-full h-12 border-white/10 font-black uppercase tracking-widest text-[10px]">
                              <Link href={`/checkout/${bookingId}`}>Finish paying this order instead</Link>
                            </Button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => { setSplitLegs([]); setSplitIndex(0); setSplitPaidCents(0); setSplitResumeIndex(null); setSplitError(null); }}
                              className="w-full text-[10px] font-black uppercase tracking-widest text-foreground/40 hover:text-foreground transition-colors"
                            >
                              Pay the rest another way
                            </button>
                          )}
                        </>
                      )}
                    </motion.div>
                  ) : clientSecret ? (
                    <motion.div key="payment" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-6">
                      {splitLegs.length > 1 && (
                        <SplitPaymentProgress legs={splitLegs} currentIndex={splitIndex} paidCents={splitPaidCents} />
                      )}
                      <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: "night", variables: { colorPrimary: "#1a9999", colorBackground: "#1a1a1a", colorText: "#ffffff", borderRadius: "12px" } } }}>
                        <PaymentForm clientSecret={clientSecret} amount={payableAmount ?? totalWithShipping} onSuccess={handlePaymentSuccess} agreedToTOS={agreedToTOS} cardProgress={splitLegs.length > 1 ? `Card ${splitIndex + 1} of ${splitLegs.length}` : undefined} />
                      </Elements>
                    </motion.div>
                  ) : (
                    <motion.div key="checkout-options" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-6">
                      <div className="space-y-3" id="checkout-plan">
                        <h4 className="text-[10px] font-black uppercase tracking-widest text-primary">Payment Method</h4>
                        <p className="text-[9px] font-bold uppercase tracking-widest text-foreground/40">Cards, Apple Pay, Google Pay and Venmo accepted.</p>
                        <button onClick={() => setPaymentMethod("now")} className={`w-full flex items-center justify-between p-4 rounded-xl border-2 transition-all ${paymentMethod === "now" ? "border-primary bg-primary/10" : "border-white/5 hover:border-white/20"}`}>
                          <div className="flex items-center gap-3">
                            <CreditCard className="h-5 w-5" />
                            <span className="text-xs font-black uppercase tracking-widest">Pay Now</span>
                          </div>
                          {paymentMethod === "now" && <div className="h-2 w-2 rounded-full bg-primary" />}
                        </button>
                        {requiresInstallation && (
                          <>
                            <button onClick={() => setPaymentMethod("deposit")} className={`w-full flex items-center justify-between p-4 rounded-xl border-2 transition-all ${paymentMethod === "deposit" ? "border-primary bg-primary/10" : "border-white/5 hover:border-white/20"}`}>
                              <div className="text-left">
                                <div className="flex items-center gap-3">
                                  <CreditCard className="h-5 w-5" />
                                  <span className="text-xs font-black uppercase tracking-widest">30% Down Payment</span>
                                </div>
                                <span className="text-[8px] bg-primary/20 text-primary px-1.5 py-0.5 rounded font-black mt-1 inline-block ml-8">SCHEDULE NOW · PAY REST ON ARRIVAL</span>
                              </div>
                              {paymentMethod === "deposit" && <div className="h-2 w-2 rounded-full bg-primary" />}
                            </button>
                            <button onClick={() => setPaymentMethod("arrival")} className={`w-full flex items-center justify-between p-4 rounded-xl border-2 transition-all ${paymentMethod === "arrival" ? "border-amber-500 bg-amber-500/10" : "border-white/5 hover:border-white/20"}`}>
                              <div className="text-left">
                                <div className="flex items-center gap-3">
                                  <Clock className="h-5 w-5" />
                                  <span className="text-xs font-black uppercase tracking-widest">Pay on Arrival</span>
                                </div>
                                <span className="text-[8px] bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded font-black mt-1 inline-block ml-8">30% DOWN + $10 FEE TODAY</span>
                              </div>
                              {paymentMethod === "arrival" && <div className="h-2 w-2 rounded-full bg-amber-500" />}
                            </button>
                          </>
                        )}
                        <button onClick={() => setPaymentMethod("partial")} className={`w-full flex items-center justify-between p-4 rounded-xl border-2 transition-all ${paymentMethod === "partial" ? "border-primary bg-primary/10" : "border-white/5 hover:border-white/20"}`}>
                          <div className="text-left">
                            <div className="flex items-center gap-3">
                              <CreditCard className="h-5 w-5" />
                              <span className="text-xs font-black uppercase tracking-widest">Pay a Partial Amount</span>
                            </div>
                            <span className="text-[8px] bg-primary/20 text-primary px-1.5 py-0.5 rounded font-black mt-1 inline-block ml-8">ORDER STAYS PENDING UNTIL PAID IN FULL</span>
                          </div>
                          {paymentMethod === "partial" && <div className="h-2 w-2 rounded-full bg-primary" />}
                        </button>

                        {requiresInstallation && paymentMethod === "deposit" && (
                          <div className="p-4 rounded-xl bg-primary/10 border border-primary/20">
                            <p className="text-[9px] text-primary font-bold uppercase tracking-wider leading-relaxed">
                              Pay ${depositPreview.toFixed(2)} today (30% of ${totalWithShipping.toFixed(2)}) to lock in your appointment. The remaining ${(totalWithShipping - depositPreview).toFixed(2)} is due when the technician arrives.
                            </p>
                          </div>
                        )}
                        {requiresInstallation && paymentMethod === "arrival" && (
                          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
                            <p className="text-[9px] text-amber-400 font-bold uppercase tracking-wider leading-relaxed">
                              Pay ${(depositPreview + ARRIVAL_FEE).toFixed(2)} today: the ${depositPreview.toFixed(2)} 30% down payment plus a ${ARRIVAL_FEE.toFixed(2)} arrival fee. The fee is a separate charge and is not credited toward your total. The remaining ${(totalWithShipping - depositPreview).toFixed(2)} is due when the technician arrives.
                            </p>
                          </div>
                        )}
                        {!requiresInstallation && (
                          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 space-y-2">
                            <p className="text-[9px] text-amber-400 font-bold uppercase tracking-wider leading-relaxed">
                              This is a product-only order, so it ships only once it is paid in full. Paying it in parts needs a profile so the balance can be tracked.
                            </p>
                            <button
                              type="button"
                              onClick={() => { setDeploymentChoice("install"); setPaymentMethod("deposit"); }}
                              className="text-[9px] font-black uppercase tracking-widest text-amber-300 hover:underline"
                            >
                              Convert it to a 30% down installation job instead
                            </button>
                          </div>
                        )}

                        {paymentMethod !== "arrival" && (
                          <div className="p-4 rounded-xl bg-primary/10 border border-primary/20 space-y-2">
                            {paymentMethod === "partial" && (
                              <>
                            <label htmlFor="partial-amount" className="text-[9px] text-primary font-black uppercase tracking-widest">Amount to pay now</label>
                            <Input
                              id="partial-amount"
                              type="number"
                              min="0.50"
                              max={totalWithShipping.toFixed(2)}
                              step="0.01"
                              inputMode="decimal"
                              value={partialAmountInput}
                              onChange={(e) => setPartialAmountInput(e.target.value)}
                              className="bg-white/5 border-white/10 h-11"
                            />
                            <p className="text-[9px] text-primary font-bold uppercase tracking-wider leading-relaxed">
                              Pay any amount between $0.50 and ${totalWithShipping.toFixed(2)}. {requiresInstallation
                                ? `Reaching the ${depositPreview.toFixed(2)} 30% down payment schedules your job; the balance is due when the technician arrives.`
                                : "The order stays pending and ships only once the balance is paid."}
                            </p>
                            {!requiresInstallation && !user && !accountPassword && (
                              <p className="text-[9px] font-black uppercase tracking-widest text-amber-400">Product orders need a profile to pay in parts: add a password above or sign in.</p>
                            )}
                              </>
                            )}

                            <label className="flex items-start gap-3 pt-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={splitAcrossCards}
                                onChange={(e) => {
                                  setSplitAcrossCards(e.target.checked);
                                  setSplitError(null);
                                  if (e.target.checked) seedSplitCards(dueToday);
                                }}
                                className="h-4 w-4 mt-0.5 rounded border-white/10 bg-white/5 text-primary focus:ring-primary"
                              />
                              <span>
                                <span className="block text-[9px] text-primary font-black uppercase tracking-widest">Split this payment across multiple cards</span>
                                <span className="block text-[9px] text-primary/70 font-bold uppercase tracking-wider mt-1">Each card is charged separately, and together they must cover the ${dueToday.toFixed(2)} due today.</span>
                              </span>
                            </label>

                            {splitAcrossCards && (
                              <div className="space-y-2">
                                {cardInputs.map((value, index) => (
                                  <div key={index} className="flex items-center gap-2">
                                    <span className="w-14 text-[9px] font-black uppercase tracking-widest text-primary">Card {index + 1}</span>
                                    <Input
                                      type="number"
                                      min="0.50"
                                      step="0.01"
                                      inputMode="decimal"
                                      value={value}
                                      onChange={(e) => {
                                        const next = [...cardInputs];
                                        next[index] = e.target.value;
                                        setCardInputs(next);
                                      }}
                                      className="bg-white/5 border-white/10 h-10 flex-1"
                                      aria-label={`Amount on card ${index + 1}`}
                                    />
                                    {cardInputs.length > 2 && (
                                      <button
                                        type="button"
                                        aria-label={`Remove card ${index + 1}`}
                                        onClick={() => setCardInputs(cardInputs.filter((_, i) => i !== index))}
                                        className="h-10 w-10 rounded-lg border border-white/10 text-foreground/40 hover:text-foreground transition-colors"
                                      >
                                        <X className="h-4 w-4 mx-auto" />
                                      </button>
                                    )}
                                  </div>
                                ))}
                                <div className="flex items-center justify-between gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => setCardInputs([...cardInputs, ""])}
                                    disabled={cardInputs.length >= 4}
                                    className="text-[9px] font-black uppercase tracking-widest text-primary hover:underline disabled:opacity-40 disabled:no-underline"
                                  >
                                    + Add another card
                                  </button>
                                  <span className="text-[9px] font-black uppercase tracking-widest text-primary/70">
                                    Cards total ${cardInputs.reduce((sum, value) => sum + (Number(value) || 0), 0).toFixed(2)} / ${dueToday.toFixed(2)}
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {requiresInstallation && (
                        <div id="card-on-file-consent-box" className={`p-4 rounded-xl border ${cardOnFileConsent ? "bg-green-500/10 border-green-500/30" : "bg-primary/10 border-primary/30"}`}>
                          <label className="flex items-start gap-3 cursor-pointer">
                            <input
                              type="checkbox"
                              id="card-on-file-consent"
                              checked={cardOnFileConsent}
                              onChange={(e) => setCardOnFileConsent(e.target.checked)}
                              className="h-4 w-4 rounded border-white/10 bg-white/5 text-primary focus:ring-primary mt-0.5"
                            />
                            <span>
                              <span className="block text-[9px] font-black uppercase tracking-widest text-primary">
                                Save this card for the ${RESTOCKING_FEE.toFixed(2)} late-cancellation fee
                              </span>
                              <span className="mt-1 block text-[9px] font-bold uppercase tracking-wider text-foreground/55 leading-relaxed">
                                {CARD_ON_FILE_CONSENT_TEXT}
                              </span>
                            </span>
                          </label>
                          {!cardOnFileConsent && (
                            <p className="mt-2 text-[8px] font-black uppercase tracking-widest text-amber-400">
                              Required for installation checkout.
                            </p>
                          )}
                        </div>
                      )}

                      <div id="checkout-tos" className="p-4 rounded-xl bg-white/5 border border-white/10" data-checkout-problem={!agreedToTOS ? "true" : undefined}>
                        <div className="flex items-start gap-3">
                          <input type="checkbox" id="tos" checked={agreedToTOS} onChange={() => { if (!agreedToTOS) setShowTermsModal(true); else setAgreedToTOS(false); }} className="h-4 w-4 rounded border-white/10 bg-white/5 text-primary focus:ring-primary mt-1" />
                          <label htmlFor="tos" className="text-[9px] font-black uppercase tracking-widest text-foreground/60 leading-relaxed cursor-pointer">
                            I accept the <button type="button" onClick={() => setShowTermsModal(true)} className="text-primary hover:underline">Terms of Service</button> {requiresInstallation && `and understand the $${RESTOCKING_FEE.toFixed(2)} restocking fee applies to cancellations within 24 hours of the installation window.`}
                          </label>
                        </div>
                      </div>

                      {!agreedToTOS && <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-start gap-3"><Shield className="h-5 w-5 text-amber-400 shrink-0" /><p className="text-sm text-amber-400">Please read and accept the Terms of Service to proceed.</p></div>}
                      {requiresInstallation && !user && !accountPassword && <div className="p-4 rounded-xl bg-primary/10 border border-primary/20 flex items-start gap-3"><UserPlus className="h-5 w-5 text-primary shrink-0" /><p className="text-sm text-primary">Create a password above or sign in to proceed with installation booking.</p></div>}
                      {Object.keys(validationErrors).length > 0 && <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-3"><AlertCircle className="h-5 w-5 text-red-400 shrink-0" /><p className="text-sm text-red-400">Please fix the validation errors above before proceeding.</p></div>}

                      <Button onClick={() => startCheckout(paymentMethod)} className={`w-full text-white border-none h-16 text-lg font-black uppercase tracking-widest shadow-2xl rounded-xl ${paymentMethod === "arrival" ? "bg-amber-500 hover:bg-amber-600 shadow-amber-500/30" : "blue-gradient shadow-primary/30"}`} disabled={!agreedToTOS || isLoading || shippingUnavailable || (requiresInstallation && !user && !accountPassword) || (paymentMethod === "partial" && !requiresInstallation && !user && !accountPassword) || (requiresInstallation && !cardOnFileConsent) || Object.keys(validationErrors).length > 0}>
                        {isLoading ? (<Loader2 className="h-6 w-6 animate-spin" />) : paymentMethod === "arrival" ? (<><Clock className="mr-2 h-5 w-5" />Pay ${(depositPreview + ARRIVAL_FEE).toFixed(2)} to Reserve</>) : splitAcrossCards ? (<><CreditCard className="mr-2 h-5 w-5" />Pay ${dueToday.toFixed(2)} with {Math.max(cardInputs.length, 1)} Cards</>) : paymentMethod === "deposit" ? (<><CreditCard className="mr-2 h-5 w-5" />Pay ${depositPreview.toFixed(2)} to Schedule</>) : paymentMethod === "partial" ? (<><CreditCard className="mr-2 h-5 w-5" />Pay ${partialPreview.toFixed(2)} Now</>) : (<><CreditCard className="mr-2 h-5 w-5" />Pay ${totalWithShipping.toFixed(2)}</>)}
                      </Button>
                    </motion.div>
                  )}
                </AnimatePresence>

              <div className="mt-8 pt-8 border-t border-white/5 grid grid-cols-2 gap-4">
                <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" /><span className="text-[9px] font-bold uppercase tracking-tight text-foreground/40">Secure SSL</span></div>
                <div className="flex items-center gap-2 justify-end"><Lock className="h-4 w-4 text-primary" /><span className="text-[9px] font-bold uppercase tracking-tight text-foreground/40">Encrypted</span></div>
              </div>
          </div>
        </div>
      </div>
    </>
  );
}

export default function CartCheckoutPage() {
  return (
    <Suspense fallback={<div className="flex h-[60vh] items-center justify-center"><Loader2 className="h-10 w-10 animate-spin text-primary" /></div>}>
      <CartCheckoutContent />
    </Suspense>
  );
}
// Trigger recompile
