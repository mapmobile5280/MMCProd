"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { safeNextPath } from "@/lib/redirect";
import { roleHome } from "@/lib/roles";
import {
  birthdayProblem,
  fullNameProblem,
  phoneDigits,
  phoneProblem,
} from "@/lib/profile-requirements";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Car, CheckCircle2, Loader2, Mail, MapPin, User } from "lucide-react";
import { toast } from "sonner";

/**
 * Google gives us an email and a display name. The shop needs a name for the
 * job sheet, a phone the technician can call, and a birthday for the gift
 * programme — plus, optionally, where the vehicle lives and what it is.
 *
 * Reached from /auth/bridge/complete, which sends every Google customer here
 * until these details are on the profile.
 */
const STATES = [
  "AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME",
  "MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI",
  "SC","SD","TN","TX","UT","VT","VA","WA","WV","WI","WY",
];

const VEHICLE_TYPES = ["Sedan", "SUV", "Truck", "Coupe", "Van", "Motorcycle", "Marine", "RV", "Other"];

function fieldLabel(text: string) {
  return <label className="text-[10px] font-black uppercase tracking-widest text-primary">{text}</label>;
}

function FinishAccount() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"), "/dashboard");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState("");

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [birthday, setBirthday] = useState("");

  const [showAddress, setShowAddress] = useState(false);
  const [address, setAddress] = useState({ street: "", city: "", state: "CO", zip_code: "" });
  const [showVehicle, setShowVehicle] = useState(false);
  const [vehicle, setVehicle] = useState({ year: "", make: "", model: "", type: "Sedan" });

  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          router.replace(`/login?next=${encodeURIComponent(`/welcome?next=${next}`)}`);
          return;
        }

        if (cancelled) return;
        setUserId(user.id);
        setEmail(user.email || "");

        const { data: profile } = await supabase
          .from("profiles")
          .select("full_name, phone_number, birthday, role")
          .eq("id", user.id)
          .maybeSingle();

        if (cancelled) return;

        // Finish-account onboarding is for customers only. Admin, developer
        // and staff accounts go straight to their own area.
        if (profile?.role && profile.role !== "customer") {
          router.replace(roleHome(profile.role));
          return;
        }

        const storedName = profile?.full_name || user.user_metadata?.full_name || "";
        // Only prefill a name we would accept; "mapmobilecodenver" is not one.
        // Functional updates: a fast typist must not have their input replaced
        // by the value that was already stored.
        if (!fullNameProblem(storedName)) setFullName((current) => current || storedName);
        if (profile?.phone_number) setPhone((current) => current || String(profile.phone_number));
        if (profile?.birthday) setBirthday((current) => current || String(profile.birthday).slice(0, 10));
      } catch {
        if (!cancelled) toast.error("Could not load your account details");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router, next]);

  // The one place that knows how to get back here after signing in again.
  const signInAgain = () => {
    router.replace(`/login?next=${encodeURIComponent(`/welcome?next=${next}`)}`);
  };

  /**
   * A stale Supabase session cannot be told apart from a successful save by
   * supabase-js: the request reaches Postgres as an anonymous update, RLS
   * matches no row, and no error comes back. Every save therefore proves the
   * session is still live and that the row was actually written, and says so
   * instead of quietly returning when it was not.
   */
  const handleSave = async () => {
    if (!userId) {
      setSessionExpired(true);
      toast.error("Your session expired. Sign in again to save your details.");
      return;
    }

    const found: Record<string, string> = {};
    const nameIssue = fullNameProblem(fullName);
    if (nameIssue) found.fullName = nameIssue;
    const phoneIssue = phoneProblem(phone);
    if (phoneIssue) found.phone = phoneIssue;
    const birthdayIssue = birthdayProblem(birthday);
    if (birthdayIssue) found.birthday = birthdayIssue;

    // "state" and "type" always hold a default, so they cannot be the signal
    // that the optional block was used.
    const addressTouched = Boolean(
      address.street.trim() || address.city.trim() || address.zip_code.trim()
    );
    if (addressTouched) {
      if (!address.street.trim()) found.street = "Enter the street address.";
      if (!address.city.trim()) found.city = "Enter the city.";
      if (!/^\d{5}$/.test(address.zip_code.trim())) found.zip = "Enter a 5-digit ZIP code.";
    }

    const vehicleTouched = Boolean(
      vehicle.year.trim() || vehicle.make.trim() || vehicle.model.trim()
    );
    if (vehicleTouched) {
      const year = Number(vehicle.year);
      if (!/^\d{4}$/.test(vehicle.year.trim()) || year < 1900 || year > new Date().getFullYear() + 1) {
        found.year = "Enter a 4-digit year.";
      }
      if (!vehicle.make.trim()) found.make = "Enter the make.";
      if (!vehicle.model.trim()) found.model = "Enter the model.";
    }

    setErrors(found);
    if (Object.keys(found).length > 0) {
      // Never hide an error inside a collapsed optional block.
      if (found.street || found.city || found.zip) setShowAddress(true);
      if (found.year || found.make || found.model) setShowVehicle(true);
      toast.error(found.fullName || found.phone || found.birthday || "Check the highlighted fields");
      return;
    }

    setSaving(true);
    setSessionExpired(false);
    try {
      const {
        data: { user: currentUser },
        error: sessionError,
      } = await supabase.auth.getUser();

      if (sessionError || !currentUser) {
        setSessionExpired(true);
        toast.error("Your session expired. Sign in again and your details will save.");
        return;
      }

      const cleanName = fullName.trim().replace(/\s+/g, " ");
      const parts = cleanName.split(" ");

      const { data: savedProfile, error: profileError } = await supabase
        .from("profiles")
        .update({
          full_name: cleanName,
          first_name: parts[0] || null,
          last_name: parts.slice(1).join(" ") || null,
          phone_number: phoneDigits(phone),
          birthday,
        })
        .eq("id", userId)
        .select("id")
        .maybeSingle();

      if (profileError) throw profileError;

      // No error but no row: RLS matched nothing, which means the session died
      // between the check above and this write.
      if (!savedProfile) {
        setSessionExpired(true);
        toast.error("Your sign-in expired, so nothing was saved. Sign in again to finish.");
        return;
      }

      if (addressTouched) {
        const { error } = await supabase.from("addresses").insert({
          user_id: userId,
          street: address.street.trim(),
          city: address.city.trim(),
          state: address.state.trim().toUpperCase(),
          zip_code: address.zip_code.trim(),
          label: "Home",
        });
        if (error) throw error;
      }

      if (vehicleTouched) {
        const { error } = await supabase.from("vehicles").insert({
          user_id: userId,
          year: Number(vehicle.year),
          make: vehicle.make.trim(),
          model: vehicle.model.trim(),
          type: vehicle.type,
        });
        if (error) throw error;
      }

      toast.success("Your account is ready");
      router.replace(next);
    } catch (error: any) {
      toast.error(error?.message || "Could not save your details");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <div className="mb-8">
        <p className="text-[10px] font-black uppercase tracking-[0.3em] text-primary">One last step</p>
        <h1 className="mt-2 text-4xl font-black uppercase italic tracking-tighter">Finish your account</h1>
        <p className="mt-2 text-sm text-foreground/60">
          Google confirmed your email. We still need the details our technicians use on the day of
          the install — your dashboard, cart and booking stay locked until they are saved.
        </p>
      </div>

      <div className="glass-card space-y-8 rounded-3xl border border-white/10 p-6 sm:p-8">
        {sessionExpired && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-xl border border-red-500/40 bg-red-500/10 p-4 sm:flex-row sm:items-center"
          >
            <p className="text-xs font-bold text-red-200">
              Your sign-in has expired, so your details were not saved. Sign in again to finish —
              everything you typed is still here.
            </p>
            <Button
              onClick={signInAgain}
              className="blue-gradient h-10 shrink-0 border-none px-5 text-[10px] font-black uppercase tracking-widest sm:ml-auto"
            >
              Sign in again
            </Button>
          </div>
        )}

        <div className="space-y-2">
          {fieldLabel("Email (from Google)")}
          <div className="flex h-12 items-center gap-3 rounded-md border border-white/10 bg-white/[0.03] px-3">
            <Mail className="h-4 w-4 text-foreground/40" />
            <span className="truncate font-bold">{email}</span>
            <span className="ml-auto flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-green-400">
              <CheckCircle2 className="h-3 w-3" /> Verified
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="space-y-2 sm:col-span-2">
            {fieldLabel("Full legal name")}
            <div className="relative">
              <User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/40" />
              <Input
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                placeholder="Jordan Alvarez"
                autoComplete="name"
                className={`h-12 border-white/10 bg-white/5 pl-10 font-bold ${errors.fullName ? "border-red-500/50" : ""}`}
              />
            </div>
            {errors.fullName ? (
              <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.fullName}</p>
            ) : (
              <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                First and last name as they appear on your ID — placeholders are rejected.
              </p>
            )}
          </div>

          <div className="space-y-2">
            {fieldLabel("Phone number")}
            <Input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="(303) 555-0123"
              inputMode="tel"
              autoComplete="tel"
              className={`h-12 border-white/10 bg-white/5 font-bold ${errors.phone ? "border-red-500/50" : ""}`}
            />
            {errors.phone && (
              <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.phone}</p>
            )}
          </div>

          <div className="space-y-2">
            {fieldLabel("Birthday")}
            <Input
              type="date"
              value={birthday}
              onChange={(event) => setBirthday(event.target.value)}
              max={new Date().toISOString().slice(0, 10)}
              className={`h-12 border-white/10 bg-white/5 font-bold ${errors.birthday ? "border-red-500/50" : ""}`}
            />
            {errors.birthday ? (
              <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.birthday}</p>
            ) : (
              <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                Used for the birthday gift, never sold.
              </p>
            )}
          </div>
        </div>

        <div className="space-y-4 border-t border-white/10 pt-6">
          <button
            type="button"
            onClick={() => setShowAddress((open) => !open)}
            className="flex w-full items-center gap-2 text-left text-[10px] font-black uppercase tracking-widest text-foreground/60 hover:text-foreground"
          >
            <MapPin className="h-4 w-4 text-primary" />
            Address (optional)
            <span className="ml-auto text-primary">{showAddress ? "−" : "+"}</span>
          </button>

          {showAddress && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
              <div className="space-y-2 sm:col-span-6">
                {fieldLabel("Street")}
                <Input
                  value={address.street}
                  onChange={(event) => setAddress({ ...address, street: event.target.value })}
                  placeholder="1801 California St"
                  autoComplete="street-address"
                  className={`h-12 border-white/10 bg-white/5 font-bold ${errors.street ? "border-red-500/50" : ""}`}
                />
                {errors.street && <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.street}</p>}
              </div>
              <div className="space-y-2 sm:col-span-3">
                {fieldLabel("City")}
                <Input
                  value={address.city}
                  onChange={(event) => setAddress({ ...address, city: event.target.value })}
                  placeholder="Denver"
                  autoComplete="address-level2"
                  className={`h-12 border-white/10 bg-white/5 font-bold ${errors.city ? "border-red-500/50" : ""}`}
                />
                {errors.city && <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.city}</p>}
              </div>
              <div className="space-y-2 sm:col-span-1">
                {fieldLabel("State")}
                <select
                  value={address.state}
                  onChange={(event) => setAddress({ ...address, state: event.target.value })}
                  className="h-12 w-full rounded-md border border-white/10 bg-white/5 px-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {STATES.map((state) => (
                    <option key={state} value={state}>{state}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2 sm:col-span-2">
                {fieldLabel("ZIP")}
                <Input
                  value={address.zip_code}
                  onChange={(event) => setAddress({ ...address, zip_code: event.target.value })}
                  placeholder="80202"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  className={`h-12 border-white/10 bg-white/5 font-bold ${errors.zip ? "border-red-500/50" : ""}`}
                />
                {errors.zip && <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.zip}</p>}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-4 border-t border-white/10 pt-6">
          <button
            type="button"
            onClick={() => setShowVehicle((open) => !open)}
            className="flex w-full items-center gap-2 text-left text-[10px] font-black uppercase tracking-widest text-foreground/60 hover:text-foreground"
          >
            <Car className="h-4 w-4 text-primary" />
            Vehicle (optional)
            <span className="ml-auto text-primary">{showVehicle ? "−" : "+"}</span>
          </button>

          {showVehicle && (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="space-y-2">
                {fieldLabel("Year")}
                <Input
                  value={vehicle.year}
                  onChange={(event) => setVehicle({ ...vehicle, year: event.target.value })}
                  placeholder="2019"
                  inputMode="numeric"
                  className={`h-12 border-white/10 bg-white/5 font-bold ${errors.year ? "border-red-500/50" : ""}`}
                />
                {errors.year && <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.year}</p>}
              </div>
              <div className="space-y-2">
                {fieldLabel("Make")}
                <Input
                  value={vehicle.make}
                  onChange={(event) => setVehicle({ ...vehicle, make: event.target.value })}
                  placeholder="Honda"
                  className={`h-12 border-white/10 bg-white/5 font-bold ${errors.make ? "border-red-500/50" : ""}`}
                />
                {errors.make && <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.make}</p>}
              </div>
              <div className="space-y-2">
                {fieldLabel("Model")}
                <Input
                  value={vehicle.model}
                  onChange={(event) => setVehicle({ ...vehicle, model: event.target.value })}
                  placeholder="Accord"
                  className={`h-12 border-white/10 bg-white/5 font-bold ${errors.model ? "border-red-500/50" : ""}`}
                />
                {errors.model && <p className="text-[10px] font-bold uppercase tracking-widest text-red-400">{errors.model}</p>}
              </div>
              <div className="space-y-2">
                {fieldLabel("Type")}
                <select
                  value={vehicle.type}
                  onChange={(event) => setVehicle({ ...vehicle, type: event.target.value })}
                  className="h-12 w-full rounded-md border border-white/10 bg-white/5 px-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {VEHICLE_TYPES.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3 border-t border-white/10 pt-6 sm:flex-row sm:items-center">
          {sessionExpired ? (
            <Button
              onClick={signInAgain}
              className="blue-gradient h-12 border-none px-8 text-xs font-black uppercase tracking-widest"
            >
              Sign in again
            </Button>
          ) : (
            <Button
              onClick={handleSave}
              disabled={saving}
              className="blue-gradient h-12 border-none px-8 text-xs font-black uppercase tracking-widest"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save and continue"}
            </Button>
          )}
          <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
            You can change any of this later in{" "}
            <Link href="/dashboard/profile" className="text-primary hover:underline">
              your account
            </Link>
            .
          </p>
        </div>
      </div>
    </div>
  );
}

export default function WelcomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[70vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      }
    >
      <FinishAccount />
    </Suspense>
  );
}
