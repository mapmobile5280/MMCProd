"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { GoogleAuthButton } from "@/components/auth/GoogleAuthButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckCircle2, Eye, EyeOff, Loader2, Lock, Mail, ShieldCheck, Smartphone, User, UserPlus } from "lucide-react";
import { toast } from "sonner";

export type CheckoutAccountData = {
  user: any;
  profile: any;
  vehicles: any[];
  addresses: any[];
};

type Props = {
  defaultName?: string;
  defaultEmail?: string;
  defaultPhone?: string;
  installRequired?: boolean;
  returnTo?: string;
  onAuthenticated: (data: CheckoutAccountData) => void;
  onBeforeRedirect?: () => void | Promise<void>;
  onSkip?: () => void;
};

async function loadAccount(user: any): Promise<CheckoutAccountData> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.access_token) {
    await fetch("/api/auth/ensure-profile", {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}` },
    }).catch(() => null);
  }

  const [profileRes, vehiclesRes, addressesRes] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase.from("vehicles").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
    supabase.from("addresses").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
  ]);

  return {
    user,
    profile: profileRes.data,
    vehicles: vehiclesRes.data || [],
    addresses: addressesRes.data || [],
  };
}

export function CheckoutAccount({
  defaultName = "",
  defaultEmail = "",
  defaultPhone = "",
  installRequired = false,
  returnTo,
  onAuthenticated,
  onBeforeRedirect,
  onSkip,
}: Props) {
  const [mode, setMode] = useState<"create" | "signin">("create");
  const [fullName, setFullName] = useState(defaultName);
  const [email, setEmail] = useState(defaultEmail);
  const [phone, setPhone] = useState(defaultPhone);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = returnTo || (typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "/book");

  const finishSignIn = async (user: any) => {
    const account = await loadAccount(user);
    const digits = phone.replace(/\D/g, "");

    if (digits.length === 10 && !account.profile?.phone_number) {
      const { error: phoneError } = await supabase
        .from("profiles")
        .update({ phone_number: digits })
        .eq("id", user.id);
      if (phoneError) console.error("Could not save phone to profile:", phoneError);
      account.profile = { ...account.profile, phone_number: digits };
    }

    onAuthenticated(account);
    toast.success(`Signed in as ${user.email}`);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (loading) return;
    if (!email.trim() || !password) {
      setError("Enter your email and password");
      return;
    }
    if (mode === "create" && fullName.trim().length < 2) {
      setError("Enter your full name");
      return;
    }
    const phoneDigits = phone.replace(/\D/g, "");
    if (installRequired && phoneDigits.length !== 10) {
      setError("Enter the 10-digit phone number the technician should call");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      if (mode === "create") {
        const response = await fetch("/api/auth/checkout-signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim(), password, fullName: fullName.trim(), phone: phoneDigits }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.error) throw new Error(data.error || "Could not create your account");
      }

      const { data, error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (authError) throw authError;
      if (!data.user) throw new Error("Could not sign in to the new account");

      await finishSignIn(data.user);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not continue";
      setError(message);
      if (mode === "create" && /already exists/i.test(message)) setMode("signin");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-2xl border-2 border-primary/30 bg-primary/5 p-6">
      <div className="mb-5 flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/15">
          <UserPlus className="h-5 w-5 text-primary" />
        </div>
        <div>
          <h3 className="text-sm font-black uppercase tracking-tight">
            {mode === "create" ? "Create your customer account" : "Sign in to your account"}
          </h3>
          <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-foreground/50">
            {installRequired
              ? "Required for installation — saves your vehicle, address and payments"
              : "Save your vehicles, addresses and payment methods for faster checkout"}
          </p>
        </div>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black/20 p-1">
        <button
          type="button"
          onClick={() => { setMode("create"); setError(null); }}
          className={`rounded-lg px-3 py-2 text-[9px] font-black uppercase tracking-widest transition-all ${
            mode === "create" ? "bg-primary text-primary-foreground" : "text-foreground/50 hover:text-foreground"
          }`}
        >
          Create account
        </button>
        <button
          type="button"
          onClick={() => { setMode("signin"); setError(null); }}
          className={`rounded-lg px-3 py-2 text-[9px] font-black uppercase tracking-widest transition-all ${
            mode === "signin" ? "bg-primary text-primary-foreground" : "text-foreground/50 hover:text-foreground"
          }`}
        >
          Sign in
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {mode === "create" && (
          <div className="relative">
            <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/40" />
            <Input
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              placeholder="Full name (First & Last) *"
              autoComplete="name"
              className="h-12 border-white/10 bg-white/5 pl-10"
            />
          </div>
        )}
        <div className="relative">
          <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/40" />
          <Input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Email address *"
            autoComplete="email"
            className="h-12 border-white/10 bg-white/5 pl-10"
          />
        </div>
        <div className="relative">
          <Smartphone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/40" />
          <Input
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder={installRequired ? "Phone for the technician (10 digits) *" : "Phone (optional)"}
            autoComplete="tel"
            className="h-12 border-white/10 bg-white/5 pl-10"
          />
        </div>
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/40" />
          <Input
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={mode === "create" ? "Create a password (min 6 characters) *" : "Password *"}
            autoComplete={mode === "create" ? "new-password" : "current-password"}
            className="h-12 border-white/10 bg-white/5 pl-10 pr-10"
          />
          <button
            type="button"
            onClick={() => setShowPassword((value) => !value)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-foreground/40 hover:text-foreground/70"
          >
            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3">
            <p className="text-xs font-bold text-red-400">{error}</p>
          </div>
        )}

        <Button
          type="submit"
          disabled={loading}
          className="blue-gradient h-12 w-full border-none text-xs font-black uppercase tracking-widest text-white"
        >
          {loading ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : mode === "create" ? (
            <>
              <CheckCircle2 className="mr-2 h-4 w-4" />
              Create account & continue
            </>
          ) : (
            <>
              <ShieldCheck className="mr-2 h-4 w-4" />
              Sign in & continue
            </>
          )}
        </Button>
      </form>

      <div className="my-4 flex items-center gap-3">
        <span className="h-px flex-1 bg-white/10" />
        <span className="text-[9px] font-black uppercase tracking-widest text-foreground/30">or</span>
        <span className="h-px flex-1 bg-white/10" />
      </div>

      <GoogleAuthButton next={next} onBeforeRedirect={onBeforeRedirect} label="Continue with Google" />

      {onSkip && (
        <button
          type="button"
          onClick={onSkip}
          className="mt-3 w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-foreground/50 transition-all hover:border-white/20 hover:text-foreground"
        >
          Skip for now — check out as guest
        </button>
      )}

      <p className="mt-4 flex items-start gap-2 text-[9px] font-bold uppercase leading-relaxed tracking-widest text-foreground/35">
        <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0" />
        Your account keeps your vehicles, service addresses, payment receipts and saved cards in one place.
      </p>
    </div>
  );
}
