"use client";

import { useEffect, useMemo, useState, type ComponentType } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import {
  User,
  Calendar,
  Clock,
  Receipt,
  Car,
  MapPin,
  Settings,
  LogOut,
  Plus,
  Trash2,
  Edit2,
  Save,
  Loader2,
  CheckCircle2,
  Mail,
  Smartphone,
  ShieldCheck,
  CreditCard,
  Bell,
  History,
  ChevronRight,
  Cake,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { toast } from "sonner";
import { attachBookingRelations } from "@/lib/booking-relations";

type TabId =
  | "account"
  | "appointments"
  | "history"
  | "receipts"
  | "payments"
  | "vehicles"
  | "addresses"
  | "preferences";

const TABS: { id: TabId; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: "account", label: "Account", icon: User },
  { id: "appointments", label: "Appointments", icon: Calendar },
  { id: "history", label: "History", icon: History },
  { id: "receipts", label: "Receipts", icon: Receipt },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "vehicles", label: "Vehicles", icon: Car },
  { id: "addresses", label: "Addresses", icon: MapPin },
  { id: "preferences", label: "Preferences", icon: Settings },
];

const DEFAULT_VEHICLE = { make: "", model: "", year: "", type: "Sedan" };
const DEFAULT_ADDRESS = { street: "", city: "", state: "", zip_code: "", label: "Home" };
const DEFAULT_PREFERENCES = {
  email_updates: true,
  sms_updates: false,
  marketing_opt_in: false,
  birthday_gift_opt_in: false,
  preferred_contact: "email",
};

function money(value: number | string | null | undefined) {
  return `$${Number(value || 0).toFixed(2)}`;
}

function formatDate(value: string | null | undefined, withTime = false) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not scheduled";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}

function statusStyles(status: string) {
  switch (status) {
    case "completed":
      return "bg-blue-500/10 text-blue-400 border-blue-500/20";
    case "cancelled":
      return "bg-red-500/10 text-red-400 border-red-500/20";
    case "confirmed":
      return "bg-green-500/10 text-green-400 border-green-500/20";
    default:
      return "bg-amber-500/10 text-amber-400 border-amber-500/20";
  }
}

function paymentStyles(status: string) {
  switch (status) {
    case "paid":
      return "bg-green-500/10 text-green-400 border-green-500/20";
    case "partial":
      return "bg-amber-500/10 text-amber-400 border-amber-500/20";
    default:
      return "bg-white/5 text-foreground/60 border-white/10";
  }
}

export default function ProfilePage() {
  const router = useRouter();

  const [user, setUser] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [addresses, setAddresses] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [cards, setCards] = useState<any[]>([]);
  const [cardsLoading, setCardsLoading] = useState(false);
  const [cardPolicy, setCardPolicy] = useState<any>(null);
  const [preferences, setPreferences] = useState({ ...DEFAULT_PREFERENCES });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("account");

  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState({ full_name: "", phone_number: "", birthday: "" });
  const [newEmail, setNewEmail] = useState("");

  const [isAddingVehicle, setIsAddingVehicle] = useState(false);
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [vehicleForm, setVehicleForm] = useState({ ...DEFAULT_VEHICLE });

  const [isAddingAddress, setIsAddingAddress] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressForm, setAddressForm] = useState({ ...DEFAULT_ADDRESS });

  useEffect(() => {
    async function load() {
      try {
        const {
          data: { user: authUser },
        } = await supabase.auth.getUser();

        if (!authUser) {
          router.push("/login?redirect=/dashboard/profile");
          return;
        }

        setUser(authUser);

        // OAuth users may not have a profiles row yet.
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) {
          await fetch("/api/auth/ensure-profile", {
            method: "POST",
            headers: { Authorization: `Bearer ${session.access_token}` },
          }).catch(() => null);
        }

        const [profileRes, vehiclesRes, addressesRes, bookingsRes] = await Promise.all([
          supabase.from("profiles").select("*").eq("id", authUser.id).maybeSingle(),
          supabase.from("vehicles").select("*").eq("user_id", authUser.id).order("created_at", { ascending: false }),
          supabase.from("addresses").select("*").eq("user_id", authUser.id).order("created_at", { ascending: false }),
          supabase.from("bookings").select("*").eq("user_id", authUser.id).order("created_at", { ascending: false }),
        ]);

        const profileRow = profileRes.data;
        setProfile(profileRow);
        setProfileForm({
          full_name: profileRow?.full_name || authUser.user_metadata?.full_name || "",
          phone_number: profileRow?.phone_number || "",
          birthday: profileRow?.birthday || "",
        });
        setPreferences({ ...DEFAULT_PREFERENCES, ...(profileRow?.preferences || {}) });
        setNewEmail(authUser.email || "");

        setVehicles(vehiclesRes.data || []);
        setAddresses(addressesRes.data || []);

        const bookingsWithRelations = await attachBookingRelations(supabase, bookingsRes.data || []);
        setBookings(bookingsWithRelations);

        const bookingIds = bookingsWithRelations.map((booking) => booking.id);
        if (bookingIds.length > 0) {
          const { data: paymentRows } = await supabase
            .from("booking_payments")
            .select("*")
            .in("booking_id", bookingIds)
            .order("created_at", { ascending: false });
          setPayments(paymentRows || []);
        }
      } catch (error) {
        console.error("Error loading account:", error);
        toast.error("Failed to load your account");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [router]);

  useEffect(() => {
    if (activeTab !== "payments" || !user) return;
    let cancelled = false;
    const loadCards = async () => {
      setCardsLoading(true);
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const response = await fetch("/api/payment-methods", {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await response.json().catch(() => ({}));
        if (!cancelled) {
          setCards(Array.isArray(data.cards) ? data.cards : []);
          setCardPolicy(data.cardPolicy || null);
        }
      } catch {
        if (!cancelled) toast.error("Could not load saved payment methods");
      } finally {
        if (!cancelled) setCardsLoading(false);
      }
    };
    loadCards();
    return () => { cancelled = true; };
  }, [activeTab, user]);

  const jobsOpen = (cardPolicy?.activeJobs ?? 0) > 0;

  /** The card paying for an open job can be replaced, but not removed. */
  const cardRemovalBlocked = (card: any) =>
    jobsOpen && (cards.length <= 1 || Boolean(card.isDefault));

  const handleRemoveCard = async (id: string) => {
    const card = cards.find((item) => item.id === id);
    if (card && cardRemovalBlocked(card)) {
      toast.error(
        cards.length <= 1
          ? "Add a replacement card first — a card has to stay on file while a job is open."
          : "Make another card the default first, then remove this one."
      );
      return;
    }
    if (!confirm("Remove this saved card from your account?")) return;
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again");
      const response = await fetch("/api/payment-methods", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(data.error || "Could not remove card");
      setCards((current) => current.filter((card) => card.id !== id));
      toast.success("Card removed");
    } catch (error: any) {
      toast.error(error.message || "Could not remove card");
    }
  };

  const appointments = useMemo(
    () =>
      bookings
        .filter(
          (booking) =>
            booking.scheduled_time &&
            booking.scheduled_time !== "No Installation" &&
            booking.status !== "cancelled"
        )
        .sort((a, b) => new Date(a.booking_date || 0).getTime() - new Date(b.booking_date || 0).getTime()),
    [bookings]
  );

  const history = useMemo(
    () =>
      bookings.filter(
        (booking) =>
          booking.scheduled_time === "No Installation" ||
          booking.status === "completed" ||
          booking.status === "cancelled"
      ),
    [bookings]
  );

  const bookingById = useMemo(
    () => new Map(bookings.map((booking) => [booking.id, booking])),
    [bookings]
  );

  const receipts = useMemo(
    () =>
      payments.map((payment) => ({
        ...payment,
        booking: bookingById.get(payment.booking_id) || null,
      })),
    [payments, bookingById]
  );

  const totalPaid = useMemo(
    () =>
      payments
        .filter((payment) => payment.status === "succeeded")
        .reduce((sum, payment) => sum + Number(payment.amount || 0), 0),
    [payments]
  );

  const displayName = profile?.full_name || user?.user_metadata?.full_name || user?.email || "Customer";
  const initials = displayName
    .split(" ")
    .map((part: string) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const handleUpdateProfile = async () => {
    if (!user) return;
    if (!profileForm.full_name.trim()) {
      toast.error("Please enter your full name");
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          full_name: profileForm.full_name.trim(),
          phone_number: profileForm.phone_number.trim() || null,
          birthday: profileForm.birthday || null,
        })
        .eq("id", user.id);

      if (error) throw error;

      setProfile({ ...profile, ...profileForm });
      setIsEditingProfile(false);
      toast.success("Account updated");
    } catch (error: any) {
      toast.error(error.message || "Failed to update account");
    } finally {
      setSaving(false);
    }
  };

  const handleEmailChange = async () => {
    if (!newEmail.trim() || newEmail.trim() === user?.email) return;
    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ email: newEmail.trim() });
      if (error) throw error;
      toast.success("Check your inbox to confirm the new email address");
    } catch (error: any) {
      toast.error(error.message || "Failed to update email");
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push("/");
  };

  const handleSaveVehicle = async () => {
    if (!user) return;
    if (!vehicleForm.make.trim() || !vehicleForm.model.trim() || !vehicleForm.year.trim()) {
      toast.error("Year, make and model are required");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        make: vehicleForm.make.trim(),
        model: vehicleForm.model.trim(),
        year: parseInt(vehicleForm.year),
        type: vehicleForm.type,
      };

      if (editingVehicleId) {
        const { error } = await supabase.from("vehicles").update(payload).eq("id", editingVehicleId);
        if (error) throw error;
        setVehicles(vehicles.map((vehicle) => (vehicle.id === editingVehicleId ? { ...vehicle, ...payload } : vehicle)));
        toast.success("Vehicle updated");
      } else {
        const { data, error } = await supabase
          .from("vehicles")
          .insert({ ...payload, user_id: user.id })
          .select()
          .single();
        if (error) throw error;
        setVehicles([data, ...vehicles]);
        toast.success("Vehicle saved");
      }

      setIsAddingVehicle(false);
      setEditingVehicleId(null);
      setVehicleForm({ ...DEFAULT_VEHICLE });
    } catch (error: any) {
      toast.error(error.message || "Failed to save vehicle");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteVehicle = async (id: string) => {
    if (!confirm("Remove this vehicle from your account?")) return;
    try {
      const { error } = await supabase.from("vehicles").delete().eq("id", id);
      if (error) throw error;
      setVehicles(vehicles.filter((vehicle) => vehicle.id !== id));
      toast.success("Vehicle removed");
    } catch (error: any) {
      toast.error(error.message || "Failed to remove vehicle");
    }
  };

  const handleSaveAddress = async () => {
    if (!user) return;
    if (!addressForm.street.trim() || !addressForm.city.trim() || !addressForm.state.trim() || !addressForm.zip_code.trim()) {
      toast.error("Please complete the address");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        street: addressForm.street.trim(),
        city: addressForm.city.trim(),
        state: addressForm.state.trim().toUpperCase(),
        zip_code: addressForm.zip_code.trim(),
        label: addressForm.label.trim() || "Address",
      };

      if (editingAddressId) {
        const { error } = await supabase.from("addresses").update(payload).eq("id", editingAddressId);
        if (error) throw error;
        setAddresses(addresses.map((address) => (address.id === editingAddressId ? { ...address, ...payload } : address)));
        toast.success("Address updated");
      } else {
        const { data, error } = await supabase
          .from("addresses")
          .insert({ ...payload, user_id: user.id })
          .select()
          .single();
        if (error) throw error;
        setAddresses([data, ...addresses]);
        toast.success("Address saved");
      }

      setIsAddingAddress(false);
      setEditingAddressId(null);
      setAddressForm({ ...DEFAULT_ADDRESS });
    } catch (error: any) {
      toast.error(error.message || "Failed to save address");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAddress = async (id: string) => {
    if (!confirm("Remove this address from your account?")) return;
    try {
      const { error } = await supabase.from("addresses").delete().eq("id", id);
      if (error) throw error;
      setAddresses(addresses.filter((address) => address.id !== id));
      toast.success("Address removed");
    } catch (error: any) {
      toast.error(error.message || "Failed to remove address");
    }
  };

  const handleSavePreferences = async () => {
    if (!user) return;
    setSaving(true);
    try {
      const { error } = await supabase.from("profiles").update({ preferences }).eq("id", user.id);
      if (error) throw error;
      setProfile({ ...profile, preferences });
      toast.success("Preferences saved");
    } catch (error: any) {
      toast.error(error.message || "Failed to save preferences");
    } finally {
      setSaving(false);
    }
  };

  const handleCancelBooking = async (bookingId: string) => {
    if (!confirm("Cancel this appointment?")) return;
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again to cancel this appointment.");

      // The server cancels the job and decides the fee from the appointment
      // being cancelled: inside 24 hours the $20 hold is captured, with more
      // notice it is released. Cancelling straight through PostgREST used to
      // skip that, and it failed outright on a paid job.
      const response = await fetch(`/api/bookings/${bookingId}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) {
        throw new Error(data.error || "Could not cancel this appointment.");
      }

      setBookings(bookings.map((booking) => (booking.id === bookingId ? { ...booking, status: "cancelled" } : booking)));

      if (data.fee?.ok) {
        toast.success(
          `Appointment cancelled — $${Number(data.fee.amount).toFixed(2)} late-cancellation fee charged to your card on file`
        );
      } else if (data.fee && data.fee.ok === false) {
        toast.warning(`Appointment cancelled. The fee still needs to be collected: ${data.fee.error}`);
      } else {
        toast.success("Appointment cancelled");
      }
    } catch (error: any) {
      toast.error(error?.message || "This appointment can no longer be cancelled online. Please contact support.");
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[80vh] items-center justify-center">
        <Loader2 className="h-12 w-12 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-4xl font-black uppercase italic tracking-tighter">My Account</h1>
          <p className="mt-1 text-foreground/60">Appointments, purchase history, receipts and saved details.</p>
        </div>
        <Button asChild variant="outline" className="w-fit border-white/10">
          <Link href="/dashboard">
            Dashboard
            <ChevronRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
      </div>

      <div className="mb-8 flex gap-2 overflow-x-auto rounded-2xl border border-white/10 bg-white/5 p-1">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <Button
              key={tab.id}
              variant={isActive ? "default" : "ghost"}
              onClick={() => setActiveTab(tab.id)}
              className={`h-11 shrink-0 rounded-xl px-4 text-[10px] font-black uppercase tracking-widest ${
                isActive ? "blue-gradient border-none" : "text-foreground/60"
              }`}
            >
              <Icon className="mr-2 h-4 w-4" />
              {tab.label}
            </Button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.2 }}
        >
          {activeTab === "account" && (
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
              <Card className="glass-card overflow-hidden rounded-3xl border-white/10">
                <CardContent className="space-y-4 p-8 text-center">
                  <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-primary/15 text-2xl font-black text-primary">
                    {initials || "M"}
                  </div>
                  <div>
                    <p className="text-lg font-black uppercase italic tracking-tight">{displayName}</p>
                    <p className="text-sm text-foreground/60">{user?.email}</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-left">
                    <p className="text-[9px] font-black uppercase tracking-widest text-primary">Customer number</p>
                    <p className="font-mono text-sm font-bold">{profile?.customer_number || profile?.map_id || "PENDING"}</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-left">
                    <p className="text-[9px] font-black uppercase tracking-widest text-primary">Member since</p>
                    <p className="text-sm font-bold">{formatDate(user?.created_at)}</p>
                  </div>
                  <Button variant="outline" onClick={handleSignOut} className="w-full border-white/10">
                    <LogOut className="mr-2 h-4 w-4" />
                    Sign out
                  </Button>
                </CardContent>
              </Card>

              <Card className="glass-card overflow-hidden rounded-3xl border-white/10 lg:col-span-2">
                <CardHeader className="border-b border-white/5 bg-white/[0.02]">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-xl font-black uppercase italic tracking-tight">Personal information</CardTitle>
                      <CardDescription className="text-xs font-bold uppercase tracking-widest text-foreground/40">
                        Name, phone and sign-in email
                      </CardDescription>
                    </div>
                    {!isEditingProfile && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setIsEditingProfile(true)}
                        className="h-9 rounded-xl border-white/10 text-[10px] font-black uppercase tracking-widest"
                      >
                        <Edit2 className="mr-2 h-3 w-3" />
                        Edit
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-8 p-8">
                  {isEditingProfile ? (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <div className="space-y-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-primary">Full name</label>
                          <Input
                            value={profileForm.full_name}
                            onChange={(event) => setProfileForm({ ...profileForm, full_name: event.target.value })}
                            className="h-12 border-white/10 bg-white/5 font-bold"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-primary">Phone number</label>
                          <Input
                            value={profileForm.phone_number}
                            onChange={(event) => setProfileForm({ ...profileForm, phone_number: event.target.value })}
                            placeholder="(303) 555-0123"
                            className="h-12 border-white/10 bg-white/5 font-bold"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-primary">Birthday</label>
                          <Input
                            type="date"
                            value={profileForm.birthday}
                            onChange={(event) => setProfileForm({ ...profileForm, birthday: event.target.value })}
                            className="h-12 border-white/10 bg-white/5 font-bold"
                          />
                          <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                            Optional — only used for the birthday gift if you opt in below.
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2 pt-2">
                        <Button onClick={handleUpdateProfile} disabled={saving} className="blue-gradient h-11 rounded-xl border-none px-8 text-xs font-black uppercase tracking-widest">
                          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                          Save changes
                        </Button>
                        <Button variant="outline" onClick={() => setIsEditingProfile(false)} className="h-11 rounded-xl border-white/10 px-8 text-xs font-black uppercase tracking-widest">
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-primary">Full name</p>
                        <p className="text-lg font-bold">{profile?.full_name || "Not set"}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-primary">Phone</p>
                        <p className="text-lg font-bold">{profile?.phone_number || "Not set"}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-primary">Email</p>
                        <p className="text-lg font-bold">{user?.email}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-primary">Total paid to date</p>
                        <p className="text-lg font-bold text-primary">{money(totalPaid)}</p>
                      </div>
                    </div>
                  )}

                  <div className="border-t border-white/10 pt-6">
                    <p className="mb-3 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
                      <Mail className="h-3 w-3" /> Change email address
                    </p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        type="email"
                        value={newEmail}
                        onChange={(event) => setNewEmail(event.target.value)}
                        className="h-12 flex-1 border-white/10 bg-white/5 font-bold"
                      />
                      <Button
                        variant="outline"
                        onClick={handleEmailChange}
                        disabled={saving || !newEmail.trim() || newEmail.trim() === user?.email}
                        className="h-12 border-white/10"
                      >
                        Update email
                      </Button>
                    </div>
                    <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                      We will send a confirmation link before the change takes effect.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {activeTab === "appointments" && (
            <div className="space-y-5">
              {appointments.length === 0 ? (
                <Card className="glass-card rounded-3xl border-dashed border-white/10 py-20 text-center">
                  <Calendar className="mx-auto mb-4 h-12 w-12 text-foreground/20" />
                  <p className="font-bold uppercase tracking-widest text-foreground/40">No upcoming appointments</p>
                  <Button asChild className="blue-gradient mt-6 border-none">
                    <Link href="/book">Book an installation</Link>
                  </Button>
                </Card>
              ) : (
                appointments.map((booking) => {
                  const remaining = Math.max(0, Number(booking.total_amount || 0) - Number(booking.paid_amount || 0));
                  return (
                    <Card key={booking.id} className="glass-card overflow-hidden rounded-3xl border-white/10">
                      <CardContent className="flex flex-col gap-6 p-6 lg:flex-row lg:items-center lg:justify-between">
                        <div className="flex items-start gap-4">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10">
                            <Calendar className="h-6 w-6 text-primary" />
                          </div>
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-black uppercase italic tracking-tight">
                                {booking.service?.name || "Installation"}
                              </p>
                              <span className={`rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${statusStyles(booking.status)}`}>
                                {booking.status}
                              </span>
                              <span className={`rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${paymentStyles(booking.payment_status)}`}>
                                {booking.payment_status}
                              </span>
                            </div>
                            <p className="flex items-center gap-2 text-sm font-bold">
                              <Clock className="h-3 w-3 text-primary" />
                              {formatDate(booking.booking_date)} · {booking.scheduled_time}
                            </p>
                            {(booking.vehicle || booking.address) && (
                              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-foreground/50">
                                <Car className="h-3 w-3" />
                                {booking.vehicle
                                  ? `${booking.vehicle.year} ${booking.vehicle.make} ${booking.vehicle.model}`
                                  : "Vehicle TBD"}
                                {booking.address
                                  ? ` · ${booking.address.street}, ${booking.address.city}`
                                  : ""}
                              </p>
                            )}
                            <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
                              Total {money(booking.total_amount)} · Paid {money(booking.paid_amount)}
                              {remaining > 0 ? ` · Due ${money(remaining)}` : ""}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {booking.payment_status !== "paid" && (
                            <Button asChild size="sm" className="blue-gradient h-10 border-none text-[10px] font-black uppercase tracking-widest">
                              <Link href={`/checkout/${booking.id}`}>
                                <CreditCard className="mr-2 h-3 w-3" />
                                Pay {money(remaining)}
                              </Link>
                            </Button>
                          )}

                          <Button asChild variant="outline" size="sm" className="h-10 border-white/10 text-[10px] font-black uppercase tracking-widest">
                            <Link href={`/book?edit=${booking.id}`}>Reschedule</Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleCancelBooking(booking.id)}
                            className="h-10 text-[10px] font-black uppercase tracking-widest text-red-400 hover:bg-red-500/10"
                          >
                            Cancel
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>
          )}

          {activeTab === "history" && (
            <div className="space-y-4">
              {history.length === 0 ? (
                <Card className="glass-card rounded-3xl border-dashed border-white/10 py-20 text-center">
                  <History className="mx-auto mb-4 h-12 w-12 text-foreground/20" />
                  <p className="font-bold uppercase tracking-widest text-foreground/40">No past orders yet</p>
                </Card>
              ) : (
                history.map((booking) => (
                  <Card key={booking.id} className="glass-card rounded-3xl border-white/10">
                    <CardContent className="flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-black uppercase italic tracking-tight">
                            {booking.service?.name ||
                              (booking.scheduled_time === "No Installation" ? "Product order" : "Installation")}
                          </p>
                          <span className={`rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${statusStyles(booking.status)}`}>
                            {booking.status}
                          </span>
                          <span className={`rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${paymentStyles(booking.payment_status)}`}>
                            {booking.payment_status}
                          </span>
                        </div>
                        <p className="mt-1 text-[10px] font-black uppercase tracking-widest text-foreground/40">
                          Placed {formatDate(booking.created_at, true)}
                          {booking.scheduled_time && booking.scheduled_time !== "No Installation"
                            ? ` · ${formatDate(booking.booking_date)} ${booking.scheduled_time}`
                            : " · Shipping order"}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-lg font-black text-primary">{money(booking.total_amount)}</p>
                        <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">Order {booking.id.slice(0, 8)}</p>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          )}

          {activeTab === "receipts" && (
            <div className="space-y-4">
              <Card className="glass-card rounded-3xl border-primary/20 bg-primary/5">
                <CardContent className="flex items-center justify-between p-6">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-primary">Total paid</p>
                    <p className="text-3xl font-black italic text-primary">{money(totalPaid)}</p>
                  </div>
                  <Receipt className="h-8 w-8 text-primary/60" />
                </CardContent>
              </Card>

              {receipts.length === 0 ? (
                <Card className="glass-card rounded-3xl border-dashed border-white/10 py-20 text-center">
                  <Receipt className="mx-auto mb-4 h-12 w-12 text-foreground/20" />
                  <p className="font-bold uppercase tracking-widest text-foreground/40">No receipts yet</p>
                </Card>
              ) : (
                receipts.map((receipt) => (
                  <Card key={receipt.id} className="glass-card rounded-3xl border-white/10">
                    <CardContent className="flex flex-col gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-4">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-green-500/20 bg-green-500/10">
                          <CheckCircle2 className="h-5 w-5 text-green-400" />
                        </div>
                        <div>
                          <p className="font-bold">
                            {receipt.booking?.service?.name ||
                              (receipt.booking?.scheduled_time === "No Installation"
                                ? "Product order"
                                : receipt.booking
                                  ? "Installation"
                                  : "Payment")}
                          </p>
                          <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
                            {formatDate(receipt.created_at, true)} · {receipt.payment_type || "payment"}
                            {receipt.payment_intent_id ? ` · ${String(receipt.payment_intent_id).slice(-10)}` : ""}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-4 sm:text-right">
                        <div>
                          <p className="text-lg font-black text-primary">{money(receipt.amount)}</p>
                          <p className="text-[9px] font-black uppercase tracking-widest text-foreground/40">{receipt.status}</p>
                        </div>
                        {receipt.booking && (
                          <Button asChild variant="ghost" size="sm" className="text-primary">
                            <Link href="/dashboard/jobs">
                              <ChevronRight className="h-4 w-4" />
                            </Link>
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          )}

          {activeTab === "payments" && (
            <div className="space-y-6">
              <div>
                <h2 className="text-2xl font-black uppercase italic tracking-tight">Payment methods</h2>
                <p className="text-xs font-bold uppercase tracking-widest text-foreground/40">
                  Cards are saved securely by Stripe. While a job is open, a card stays on file and
                  changing the card that pays for it places a $20 authorization.
                </p>
              </div>

              {cardsLoading ? (
                <div className="flex items-center gap-2 py-10 text-sm text-foreground/40">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading saved cards…
                </div>
              ) : cards.length === 0 ? (
                <Card className="glass-card rounded-3xl border-dashed border-white/10 py-20 text-center">
                  <CreditCard className="mx-auto mb-4 h-12 w-12 text-foreground/20" />
                  <p className="font-bold uppercase tracking-widest text-foreground/40">No saved cards yet</p>
                  <p className="mx-auto mt-2 max-w-md text-xs text-foreground/40">
                    Your card will appear here after your next checkout while signed in. Card details are stored by Stripe, never on our servers.
                  </p>
                  <Button asChild className="blue-gradient mt-6 border-none">
                    <Link href="/book">Book an installation</Link>
                  </Button>
                </Card>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {cards.map((card) => (
                    <Card key={card.id} className="glass-card overflow-hidden rounded-3xl border-white/10">
                      <CardContent className="flex items-center justify-between p-6">
                        <div className="flex items-center gap-4">
                          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10">
                            <CreditCard className="h-6 w-6 text-primary" />
                          </div>
                          <div>
                            <p className="font-black uppercase tracking-widest">
                              {String(card.brand || "card").replace("_", " ")} •••• {card.last4}
                            </p>
                            <p className="text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                              Expires {String(card.expMonth || "--").padStart(2, "0")}/{String(card.expYear || "--").slice(-2)}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRemoveCard(card.id)}
                          disabled={cardRemovalBlocked(card)}
                          title={
                            cardRemovalBlocked(card)
                              ? "A card has to stay on file while a job is open"
                              : undefined
                          }
                          className="h-9 w-9 rounded-lg text-foreground/40 hover:bg-red-500/10 hover:text-red-400 disabled:opacity-40"
                          aria-label="Remove saved card"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "vehicles" && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-2xl font-black uppercase italic tracking-tight">Saved vehicles</h2>
                  <p className="text-xs font-bold uppercase tracking-widest text-foreground/40">Used to prefill bookings</p>
                </div>
                <Button
                  onClick={() => {
                    setIsAddingVehicle(true);
                    setEditingVehicleId(null);
                    setVehicleForm({ ...DEFAULT_VEHICLE });
                  }}
                  className="blue-gradient h-11 rounded-xl border-none px-6 text-[10px] font-black uppercase tracking-widest"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add vehicle
                </Button>
              </div>

              {isAddingVehicle && (
                <Card className="glass-card mb-2 overflow-hidden rounded-3xl border-primary/30 bg-primary/5">
                  <CardHeader>
                    <CardTitle className="text-lg font-black uppercase italic tracking-tight">
                      {editingVehicleId ? "Edit vehicle" : "New vehicle"}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary">Year</label>
                        <Input value={vehicleForm.year} onChange={(event) => setVehicleForm({ ...vehicleForm, year: event.target.value })} placeholder="2024" className="h-12 border-white/10 bg-white/10 font-bold" />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary">Make</label>
                        <Input value={vehicleForm.make} onChange={(event) => setVehicleForm({ ...vehicleForm, make: event.target.value })} placeholder="Ford" className="h-12 border-white/10 bg-white/10 font-bold" />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary">Model</label>
                        <Input value={vehicleForm.model} onChange={(event) => setVehicleForm({ ...vehicleForm, model: event.target.value })} placeholder="F-150" className="h-12 border-white/10 bg-white/10 font-bold" />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary">Type</label>
                        <select
                          value={vehicleForm.type}
                          onChange={(event) => setVehicleForm({ ...vehicleForm, type: event.target.value })}
                          className="flex h-12 w-full rounded-md border border-white/10 bg-white/10 px-3 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          {["Sedan", "SUV", "Truck", "Coupe", "Motorcycle", "Marine"].map((type) => (
                            <option key={type} value={type}>
                              {type}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="flex gap-2 pt-2">
                      <Button onClick={handleSaveVehicle} disabled={saving} className="blue-gradient h-11 rounded-xl border-none px-8 text-xs font-black uppercase tracking-widest">
                        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                        {editingVehicleId ? "Update" : "Save"}
                      </Button>
                      <Button variant="outline" onClick={() => { setIsAddingVehicle(false); setEditingVehicleId(null); }} className="h-11 rounded-xl border-white/10 px-8 text-xs font-black uppercase tracking-widest">
                        Cancel
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}

              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                {vehicles.length === 0 ? (
                  <div className="col-span-full rounded-3xl border border-dashed border-white/10 py-20 text-center">
                    <Car className="mx-auto mb-4 h-12 w-12 text-foreground/20" />
                    <p className="font-bold uppercase tracking-widest text-foreground/40">No vehicles saved</p>
                  </div>
                ) : (
                  vehicles.map((vehicle) => (
                    <Card key={vehicle.id} className="glass-card group overflow-hidden rounded-3xl border-white/10 hover:border-primary/50">
                      <CardContent className="p-6">
                        <div className="mb-4 flex items-start justify-between">
                          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10">
                            <Car className="h-6 w-6 text-primary" />
                          </div>
                          <div className="flex gap-2">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => {
                                setVehicleForm({
                                  make: vehicle.make || "",
                                  model: vehicle.model || "",
                                  year: String(vehicle.year || ""),
                                  type: vehicle.type || "Sedan",
                                });
                                setEditingVehicleId(vehicle.id);
                                setIsAddingVehicle(true);
                              }}
                              className="h-8 w-8 rounded-lg text-foreground/40 hover:bg-primary/10 hover:text-primary"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => handleDeleteVehicle(vehicle.id)} className="h-8 w-8 rounded-lg text-foreground/40 hover:bg-red-500/10 hover:text-red-500">
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                        <h3 className="text-xl font-black uppercase italic tracking-tight">
                          {vehicle.year} {vehicle.make}
                        </h3>
                        <p className="mb-2 text-lg font-bold text-primary">{vehicle.model}</p>
                        <span className="inline-block rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-foreground/60">
                          {vehicle.type}
                        </span>
                      </CardContent>
                    </Card>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "addresses" && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-2xl font-black uppercase italic tracking-tight">Saved addresses</h2>
                  <p className="text-xs font-bold uppercase tracking-widest text-foreground/40">Installation and shipping locations</p>
                </div>
                <Button
                  onClick={() => {
                    setIsAddingAddress(true);
                    setEditingAddressId(null);
                    setAddressForm({ ...DEFAULT_ADDRESS });
                  }}
                  className="blue-gradient h-11 rounded-xl border-none px-6 text-[10px] font-black uppercase tracking-widest"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add address
                </Button>
              </div>

              {isAddingAddress && (
                <Card className="glass-card mb-2 overflow-hidden rounded-3xl border-primary/30 bg-primary/5">
                  <CardHeader>
                    <CardTitle className="text-lg font-black uppercase italic tracking-tight">
                      {editingAddressId ? "Edit address" : "New address"}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="space-y-2 md:col-span-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary">Street address</label>
                        <Input value={addressForm.street} onChange={(event) => setAddressForm({ ...addressForm, street: event.target.value })} placeholder="123 Main St" className="h-12 border-white/10 bg-white/10 font-bold" />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary">City</label>
                        <Input value={addressForm.city} onChange={(event) => setAddressForm({ ...addressForm, city: event.target.value })} placeholder="Denver" className="h-12 border-white/10 bg-white/10 font-bold" />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-primary">State</label>
                          <Input value={addressForm.state} onChange={(event) => setAddressForm({ ...addressForm, state: event.target.value })} placeholder="CO" maxLength={2} className="h-12 border-white/10 bg-white/10 font-bold" />
                        </div>
                        <div className="space-y-2">
                          <label className="text-[10px] font-black uppercase tracking-widest text-primary">ZIP</label>
                          <Input value={addressForm.zip_code} onChange={(event) => setAddressForm({ ...addressForm, zip_code: event.target.value })} placeholder="80202" className="h-12 border-white/10 bg-white/10 font-bold" />
                        </div>
                      </div>
                      <div className="space-y-2 md:col-span-2">
                        <label className="text-[10px] font-black uppercase tracking-widest text-primary">Label</label>
                        <Input value={addressForm.label} onChange={(event) => setAddressForm({ ...addressForm, label: event.target.value })} placeholder="Home, Office..." className="h-12 border-white/10 bg-white/10 font-bold" />
                      </div>
                    </div>
                    <div className="flex gap-2 pt-2">
                      <Button onClick={handleSaveAddress} disabled={saving} className="blue-gradient h-11 rounded-xl border-none px-8 text-xs font-black uppercase tracking-widest">
                        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                        {editingAddressId ? "Update" : "Save"}
                      </Button>
                      <Button variant="outline" onClick={() => { setIsAddingAddress(false); setEditingAddressId(null); }} className="h-11 rounded-xl border-white/10 px-8 text-xs font-black uppercase tracking-widest">
                        Cancel
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}

              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                {addresses.length === 0 ? (
                  <div className="col-span-full rounded-3xl border border-dashed border-white/10 py-20 text-center">
                    <MapPin className="mx-auto mb-4 h-12 w-12 text-foreground/20" />
                    <p className="font-bold uppercase tracking-widest text-foreground/40">No addresses saved</p>
                  </div>
                ) : (
                  addresses.map((address) => (
                    <Card key={address.id} className="glass-card group overflow-hidden rounded-3xl border-white/10 hover:border-primary/50">
                      <CardContent className="p-6">
                        <div className="mb-4 flex items-start justify-between">
                          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10">
                            <MapPin className="h-6 w-6 text-primary" />
                          </div>
                          <div className="flex gap-2">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => {
                                setAddressForm({
                                  street: address.street || "",
                                  city: address.city || "",
                                  state: address.state || "",
                                  zip_code: address.zip_code || "",
                                  label: address.label || "Home",
                                });
                                setEditingAddressId(address.id);
                                setIsAddingAddress(true);
                              }}
                              className="h-8 w-8 rounded-lg text-foreground/40 hover:bg-primary/10 hover:text-primary"
                            >
                              <Edit2 className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => handleDeleteAddress(address.id)} className="h-8 w-8 rounded-lg text-foreground/40 hover:bg-red-500/10 hover:text-red-500">
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                        <h3 className="mb-2 text-lg font-black uppercase italic tracking-tight">{address.label || "Address"}</h3>
                        <p className="text-sm font-bold text-foreground/80">{address.street}</p>
                        <p className="mt-1 text-[10px] font-black uppercase tracking-widest text-foreground/40">
                          {address.city}, {address.state} {address.zip_code}
                        </p>
                      </CardContent>
                    </Card>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === "preferences" && (
            <Card className="glass-card overflow-hidden rounded-3xl border-white/10">
              <CardHeader className="border-b border-white/5 bg-white/[0.02]">
                <CardTitle className="flex items-center gap-2 text-xl font-black uppercase italic tracking-tight">
                  <Bell className="h-5 w-5 text-primary" />
                  Preferences
                </CardTitle>
                <CardDescription className="text-xs font-bold uppercase tracking-widest text-foreground/40">
                  How we contact you about appointments and orders
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6 p-8">
                {[
                  { key: "email_updates" as const, label: "Email updates", detail: "Appointment reminders, receipts and order status.", icon: Mail },
                  { key: "sms_updates" as const, label: "Text message updates", detail: "Technician arrival and day-of appointment alerts.", icon: Smartphone },
                  { key: "marketing_opt_in" as const, label: "Offers and product news", detail: "Promo codes, new arrivals and occasional catalog drops.", icon: CreditCard },
                  { key: "birthday_gift_opt_in" as const, label: "Birthday gift", detail: "A one-time gift around your birthday, if you have saved a date above.", icon: Cake },
                ].map((item) => {
                  const Icon = item.icon;
                  const checked = Boolean(preferences[item.key]);
                  return (
                    <label key={item.key} className="flex cursor-pointer items-start gap-4 rounded-2xl border border-white/10 bg-white/5 p-4">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => setPreferences({ ...preferences, [item.key]: event.target.checked })}
                        className="mt-1 h-4 w-4 rounded border-white/10 bg-white/5 text-primary focus:ring-primary"
                      />
                      <div>
                        <p className="flex items-center gap-2 text-sm font-black uppercase tracking-widest">
                          <Icon className="h-3.5 w-3.5 text-primary" />
                          {item.label}
                        </p>
                        <p className="mt-1 text-xs text-foreground/50">{item.detail}</p>
                      </div>
                    </label>
                  );
                })}

                <div className="space-y-2">
                  <label className="text-[10px] font-black uppercase tracking-widest text-primary">Preferred contact method</label>
                  <select
                    value={preferences.preferred_contact}
                    onChange={(event) => setPreferences({ ...preferences, preferred_contact: event.target.value })}
                    className="flex h-12 w-full rounded-md border border-white/10 bg-white/5 px-3 py-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <option value="email">Email</option>
                    <option value="sms">Text message</option>
                    <option value="phone">Phone call</option>
                  </select>
                </div>

                <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 p-3 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  We never sell your contact details.
                </div>

                <Button onClick={handleSavePreferences} disabled={saving} className="blue-gradient h-12 rounded-xl border-none px-8 text-xs font-black uppercase tracking-widest">
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                  Save preferences
                </Button>
              </CardContent>
            </Card>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
