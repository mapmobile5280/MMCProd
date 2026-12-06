"use client";

import { useState, useEffect, Suspense } from "react";
import { supabase } from "@/lib/supabase";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { motion } from "framer-motion";
import { Loader2, Briefcase, UserRound } from "lucide-react";
import Image from "next/image";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { GoogleAuthButton } from "@/components/auth/GoogleAuthButton";
import { isStaffRole, roleHome, roleLabel } from "@/lib/roles";

type Mode = "customer" | "staff";

function LoginContent() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<Mode>("customer");
  const searchParams = useSearchParams();
  const redirect = searchParams.get("redirect") || "/dashboard";

  useEffect(() => {
    supabase.auth.getSession();
    if (searchParams.get("mode") === "staff") setMode("staff");
    // Google sign-in on the staff door refuses non-staff accounts; say so here
    // rather than dropping the person on a page with no explanation.
    if (searchParams.get("error") === "not-staff") {
      toast.error("That Google account is not a staff account. Use your work email and password, or the Customer tab.");
    }
  }, [searchParams]);

  /**
   * The role decides where a sign-in lands, and it is read from the profile
   * rather than the auth metadata: staff get their role changed in the console
   * and their token can outlive that change.
   */
  const roleFor = async (userId: string, metadataRole?: string) => {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle();

    return (profile?.role ?? metadataRole ?? "customer") as string;
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    setLoading(true);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        toast.error(error.message);
        setLoading(false);
        return;
      }

      if (!data?.user) {
        throw new Error("No user data returned after successful auth");
      }

      if (data.session?.access_token) {
        await fetch("/api/auth/ensure-profile", {
          method: "POST",
          headers: { Authorization: `Bearer ${data.session.access_token}` },
        }).catch(() => null);
      }

      const role = await roleFor(data.user.id, data.user.user_metadata?.role);

      // The staff tab is staff-only. Signing a customer in here would silently
      // drop them on their dashboard with no hint that they used the wrong tab.
      if (mode === "staff" && !isStaffRole(role)) {
        await supabase.auth.signOut();
        toast.error("That account is not a staff account. Use the customer tab.");
        setLoading(false);
        return;
      }

      const targetPath = isStaffRole(role)
        ? roleHome(role)
        : redirect && redirect !== "/login"
        ? redirect
        : "/dashboard";

      toast.success(`Signed in as ${roleLabel(role)}. Redirecting...`);

      setTimeout(() => {
        window.location.assign(targetPath);
      }, 100);
    } catch (err: any) {
      toast.error(err.message || "An unexpected error occurred");
      setLoading(false);
    }
  };

  const isStaffTab = mode === "staff";

  return (
    <div className="flex min-h-[80vh] items-center justify-center px-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-card w-full max-w-md p-8 rounded-3xl border border-white/10 shadow-2xl"
      >
        <div className="text-center mb-6">
          <Link href="/" className="relative mx-auto mb-4 flex h-16 w-52 items-center justify-center">
            <Image
              src="https://slelguoygbfzlpylpxfs.supabase.co/storage/v1/render/image/public/project-uploads/b6d040d1-fad3-40b6-acb5-529a409fa8e6/PENUP_20260106_122704-resized-1767728177530.webp?width=400&height=200&resize=contain"
              alt="MAPmobile"
              fill
              priority
              className="object-contain"
            />
            <span className="sr-only">MAPmobile</span>
          </Link>
          <h1 className="text-2xl font-bold">Welcome Back</h1>
          <p className="text-foreground/60 mt-2">
            {isStaffTab ? "Staff sign in" : "Sign in to your account"}
          </p>
        </div>

        {/* One page, two doors: customers and staff share the form but not the
            accounts. Technicians use the tech tools login instead. */}
        <div className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1 border border-white/10">
          <button
            type="button"
            onClick={() => setMode("customer")}
            aria-pressed={!isStaffTab}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-[10px] font-black uppercase tracking-widest transition-colors ${
              !isStaffTab ? "bg-primary text-white shadow-lg shadow-primary/20" : "text-foreground/50 hover:text-white"
            }`}
          >
            <UserRound className="h-3.5 w-3.5" />
            Customer
          </button>
          <button
            type="button"
            onClick={() => setMode("staff")}
            aria-pressed={isStaffTab}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-[10px] font-black uppercase tracking-widest transition-colors ${
              isStaffTab ? "bg-primary text-white shadow-lg shadow-primary/20" : "text-foreground/50 hover:text-white"
            }`}
          >
            <Briefcase className="h-3.5 w-3.5" />
            Staff
          </button>
        </div>

        <form onSubmit={handleLogin} className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">{isStaffTab ? "Work Email" : "Email Address"}</label>
            <Input
              type="email"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="bg-white/5 border-white/10 h-12 rounded-xl"
              required
              autoComplete="email"
            />
          </div>
          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <label className="text-sm font-medium">Password</label>
              <Link href="/forgot-password" virtual-link="true" className="text-xs text-primary hover:underline">
                Forgot password?
              </Link>
            </div>
            <Input
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="bg-white/5 border-white/10 h-12 rounded-xl"
              required
              autoComplete="current-password"
            />
          </div>
          <Button
            type="submit"
            className="w-full blue-gradient text-white border-none h-12 text-lg font-black uppercase tracking-widest rounded-xl mt-4"
            disabled={loading}
          >
            {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : isStaffTab ? "Staff Sign In" : "Sign In"}
          </Button>
        </form>

        {isStaffTab ? (
          <>
            <div className="my-6 flex items-center gap-3">
              <span className="h-px flex-1 bg-white/10" />
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/40">or</span>
              <span className="h-px flex-1 bg-white/10" />
            </div>

            <GoogleAuthButton next="/admin" mode="staff" label="Staff sign in with Google" />

            <p className="text-center mt-6 text-xs leading-relaxed text-foreground/50">
              Staff accounts are created by an administrator in the staff console,
              and Google only works when it is the same email as the staff account.
              Technicians sign in to their tools with a MAP ID and access code at{" "}
              <Link href="/technician" className="text-primary font-bold hover:underline">
                tech tools
              </Link>
              .
            </p>
          </>
        ) : (
          <>
            <div className="my-6 flex items-center gap-3">
              <span className="h-px flex-1 bg-white/10" />
              <span className="text-[10px] font-black uppercase tracking-widest text-foreground/40">or</span>
              <span className="h-px flex-1 bg-white/10" />
            </div>

            <GoogleAuthButton next={redirect} />

            <p className="text-center mt-8 text-sm text-foreground/60">
              Don't have an account?{" "}
              <Link href="/register" className="text-primary font-bold hover:underline">
                Sign Up
              </Link>
            </p>
          </>
        )}
      </motion.div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
