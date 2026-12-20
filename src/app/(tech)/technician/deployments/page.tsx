"use client";

import { staffFetch } from "@/lib/staff-fetch";
import {
  endTechSession,
  loadTechSession,
  storeTechSession,
} from "@/lib/tech-session-client";
import { useTechLocationBeacon } from "@/lib/use-tech-location-beacon";
import { useGeoPermission } from "@/lib/use-geo-permission";
import { LocationPermissionCard } from "@/components/technician/LocationPermissionCard";
import { ARRIVAL_BUTTON_RADIUS_MILES, ARRIVAL_RADIUS_MILES, distanceMiles } from "@/lib/tech-tracking";
import { TechLiveMapModal } from "@/components/technician/TechLiveMapModal";
import { NewJobDialog } from "@/components/technician/NewJobDialog";
import { canGoEnRoute } from "@/lib/job-window";
import { describePlan } from "@/lib/route-plan";
import { parseVoiceBody } from "@/lib/voice-notes";
import { VoiceNote } from "@/components/VoiceNote";
import { WalkieTalkie } from "@/components/WalkieTalkie";
import { IncomingCallHost } from "@/components/InternetCall";

/** Minimum gap between automatic arrival attempts while the geofence watches. */
const AUTO_ARRIVE_RETRY_MS = 15_000;
import { SignaturePad } from "@/components/technician/SignaturePad";

import { useState, useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { motion, AnimatePresence } from "framer-motion";
import { 
  Shield, 
  Lock, 
  User, 
  Clock, 
  MapPin, 
  Car, 
  CheckCircle2, 
  AlertTriangle, 
  Loader2, 
  Volume2, 
  VolumeX,
  Bell,
  ChevronRight,
  LogOut,
  Smartphone,
  Info,
  Banknote,
  Wrench,
  Activity,
  UserCheck,
  Play,
  CheckCircle,
  Timer,
  Navigation,
  CalendarClock,
  Crosshair,
  Plus,
  Radio
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";

interface Booking {
  id: string;
  status: string;
  payment_status: string;
  payment_method: string;
  total_amount: number;
  booking_date: string;
  scheduled_time: string;
  customer_legal_name: string;
  customer_preferred_name: string;
  tech_contact_phone: string;
  service_address: string | null;
  latitude: number | null;
  longitude: number | null;
  metadata: Record<string, any> | null;
  service: { name: string } | null;
  vehicle: { make: string; model: string; year: number; type: string } | null;
  address: { street: string; city: string; state: string } | null;
  assigned_tech_id: string | null;
  start_time: string | null;
  elapsed_time?: number | null;
}

export default function DeploymentsHub() {
  const router = useRouter();
  
  // Auth State
  const [techSession, setTechSession] = useState<{ mapId: string; id: string; name: string; role?: string; expiresAt: number; token?: string } | null>(null);
  const [mapIdInput, setMapIdInput] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  
  // Data State
  const [availableDeployments, setAvailableDeployments] = useState<Booking[]>([]);
  const [myDeployments, setMyDeployments] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // A failed feed must never be indistinguishable from an empty board.
  const [feedError, setFeedError] = useState<string | null>(null);
  const [retryingFeed, setRetryingFeed] = useState(false);
  
  // UI State
  const [isMuted, setIsMuted] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date>(new Date());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [shouldAlert, setShouldAlert] = useState(false);
  const [showDashboard, setShowDashboard] = useState(false);
  const [verificationCode1, setVerificationCode1] = useState("");
  const [verificationCode2, setVerificationCode2] = useState("");
  const [showCompletionDoubleCheck, setShowCompletionDoubleCheck] = useState(false);
  const [techProfile, setTechProfile] = useState<any>(null);
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  const [overrideMapId, setOverrideMapId] = useState("");
  const [overrideCode, setOverrideCode] = useState("");
  const [isOverriding, setIsOverriding] = useState(false);
  const [incomingJob, setIncomingJob] = useState<Booking | null>(null);
  const [arrivalDistance, setArrivalDistance] = useState<number | null>(null);
  const [arriving, setArriving] = useState(false);
  const [showLiveMap, setShowLiveMap] = useState(false);
  const [showNewJob, setShowNewJob] = useState(false);
  const [startingRoute, setStartingRoute] = useState(false);
  // Customer chat: live while driving, read-only once on site.
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [messages, setMessages] = useState<Array<{ id: string; sender_role: string; sender_name: string | null; body: string; created_at: string }>>([]);
  const [messagesArchived, setMessagesArchived] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messageDraft, setMessageDraft] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  // The route dispatch handed over at "on my way": distance and drive time, so
  // the crew can see what the customer's map is tracking.
  const [givenRoute, setGivenRoute] = useState<{ distanceMiles: number; durationSeconds: number } | null>(null);
  const knownAvailableIds = useRef<Set<string>>(new Set());
  const initialLoadComplete = useRef(false);
  const arrivalRequest = useRef<string | null>(null);
  const lastArrivalAttempt = useRef(0);

  // Completion Dialog State
  const [completingJob, setCompletingJob] = useState<Booking | null>(null);
  const [vehicleYear, setVehicleYear] = useState("");
  const [vehicleMake, setVehicleMake] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [installType, setInstallType] = useState("");
  const [isSubmittingCompletion, setIsSubmittingCompletion] = useState(false);
  // Production sign-off: what was done, and the customer's signature on it.
  const [completionNotes, setCompletionNotes] = useState("");
  const [signature, setSignature] = useState<string | null>(null);

  const activeJob = myDeployments.find(
    (deployment) => deployment.status === "in_progress" || deployment.status === "confirmed"
  );
  // A claimed job is only "accepted": it does not become a drive until its own
  // day and window arrive, so the default here is accepted, not en_route.
  const activePhase =
    activeJob?.metadata?.job_phase ||
    (activeJob?.status === "in_progress" ? "in_progress" : "accepted");

  const routeDecision = activeJob
    ? canGoEnRoute(
        new Date(),
        activeJob.booking_date,
        activeJob.scheduled_time,
        activeJob.metadata?.job_minutes ? Number(activeJob.metadata.job_minutes) : undefined
      )
    : null;

  // Feed the customer's live map while driving to the job. The loop stops the
  // moment the tech is on site or the job ends, so the beacon only runs when
  // the customer actually has something to watch.
  useTechLocationBeacon(activeJob?.id ?? null, Boolean(activeJob) && activePhase === "en_route");
  // The customer's map has no other source of movement, so the device's own
  // permission is part of the job, not a browser detail.
  const geo = useGeoPermission(Boolean(activeJob) && activePhase === "en_route");
  const activeAddress =
    activeJob?.service_address ||
    [activeJob?.address?.street, activeJob?.address?.city, activeJob?.address?.state]
      .filter(Boolean)
      .join(", ");
  const navigationUrl = activeAddress
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(activeAddress)}`
    : "https://www.google.com/maps";


  // Auth Initialization
  useEffect(() => {
    const initAuth = async () => {
      // The session token is in an HttpOnly cookie now; this only resolves the
      // display identity, falling back to the cookie when storage is empty.
      const restored = await loadTechSession();
      if (restored) {
        setTechSession(restored);
        setLoading(false);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role, full_name, map_id")
          .eq("id", session.user.id)
          .single();
        
        const accessRes = await fetch("/api/auth/access", {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: "no-store",
        }).catch(() => null);
        const access = accessRes?.ok ? await accessRes.json().catch(() => null) : null;
        if (profile && Array.isArray(access?.permissions) && access.permissions.includes("tech.access")) {
          const adminSession = {
            mapId: profile.map_id || "ADMIN",
            id: session.user.id,
            name: profile.full_name || "Staff",
            role: String(access.role || profile.role),
            expiresAt: Date.now() + 10 * 60 * 60 * 1000
          };
          setTechSession(adminSession);
          storeTechSession(adminSession);
        }
      }
      setLoading(false);
    };
    initAuth();
  }, []);

  // Fetch Logic
  const fetchDeployments = async () => {
    if (!techSession) return;
    setRefreshing(true);
    try {
      // Releasing expired grace periods is housekeeping: if it fails the board
      // still loads, so it must not decide whether the feed succeeds.
      await staffFetch("/api/admin/staff/release-expired-jobs", { method: "POST" }).catch(() => {});

      // The board is read on the server: a map-ID technician has no Supabase
      // session, and `bookings_select` is granted to authenticated users only, so
      // the browser query returned nothing and the hub looked empty.
      const feedRes = await staffFetch("/api/tech/deployments", { cache: "no-store" });
      const feed = await feedRes.json().catch(() => ({}));
      if (!feedRes.ok) throw new Error(feed.error || "Could not load deployments");

      setFeedError(null);
      setTechProfile(feed.profile ?? null);
      setMyDeployments((feed.mine || []) as Booking[]);

      // A claimed job already carries its route; show it before "on my way".
      const planned = ((feed.mine || []) as Booking[]).find(
        (job) => job.metadata?.route_plan?.distanceMiles
      );
      if (planned?.metadata?.route_plan) {
        const plan = planned.metadata.route_plan as { distanceMiles: number; durationSeconds: number };
        setGivenRoute({
          distanceMiles: Number(plan.distanceMiles) || 0,
          durationSeconds: Number(plan.durationSeconds) || 0,
        });
      }

      const nextAvailable: Booking[] = feed.available || [];

      if (initialLoadComplete.current && !isMuted) {
        const newJob = nextAvailable.find(
          (job) => !knownAvailableIds.current.has(job.id)
        );
        if (newJob) {
          setIncomingJob(newJob);
          toast.info("New deployment available in your area");
        }
      }
      knownAvailableIds.current = new Set(nextAvailable.map((job) => job.id));
      initialLoadComplete.current = true;

      setAvailableDeployments(nextAvailable);
      setLastChecked(new Date());

      if (nextAvailable.length > 0 && !isMuted) {
        setShouldAlert(true);
      } else {
        setShouldAlert(false);
      }
    } catch (err) {
      console.error("Fetch Error:", err);
      const raw = err instanceof Error ? err.message : "";
      // A dropped connection surfaces as "Failed to fetch"; say something useful.
      setFeedError(
        !raw || /failed to fetch|networkerror|load failed/i.test(raw)
          ? "The deployment feed could not be reached. Check the connection and retry."
          : raw
      );
    } finally {
      setRefreshing(false);
    }
  };

  const retryFeed = async () => {
    setRetryingFeed(true);
    try {
      await fetchDeployments();
    } finally {
      setRetryingFeed(false);
    }
  };

  useEffect(() => {
    if (!techSession) return;

    fetchDeployments();
    const interval = setInterval(fetchDeployments, 30000);

    // Realtime keeps the board live; the interval remains as a reconnect-safe
    // fallback for networks that cannot hold a websocket open.
    const channel = supabase
      .channel(`deployment-hub-${techSession.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "bookings" },
        () => fetchDeployments()
      )
      .subscribe();

    // Sites does not expose a cron trigger. The hub is the always-open field
    // terminal, so it sweeps due reminders at most once an hour in addition to
    // the server cron endpoint.
    const lastSweep = Number(localStorage.getItem("reminder_sweep_at") || 0);
    if (Date.now() - lastSweep > 60 * 60 * 1000) {
      localStorage.setItem("reminder_sweep_at", String(Date.now()));
      staffFetch("/api/admin/appointments/reminders", { method: "POST" }).catch(
        (error) => console.warn("Reminder sweep failed:", error)
      );
    }

    return () => {
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, [techSession, isMuted]);

  useEffect(() => {
    if (shouldAlert && !isMuted) {
      if (audioRef.current) {
        audioRef.current.loop = true;
        audioRef.current.play().catch(e => console.log("Audio play failed:", e));
      }
    } else {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
    }
  }, [shouldAlert, isMuted]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifying(true);
    try {
      const response = await fetch("/api/technician/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mapId: mapIdInput.trim().toUpperCase(),
          accessCode: codeInput.trim(),
        }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data?.technician) {
        toast.error(data.error || "Invalid credentials or unauthorized");
        return;
      }

      const sessionData = {
        mapId: data.technician.mapId,
        id: data.technician.id,
        name: data.technician.name,
        role: data.technician.role as "admin" | "technician",
        expiresAt: data.expiresAt,
      };

      setTechSession(sessionData);
      storeTechSession(sessionData);
      toast.success(`Session established: ${sessionData.name}`);
    } catch (err) {
      toast.error("Authentication failed");
    } finally {
      setVerifying(false);
    }
  };

  const loadMessages = async (bookingId: string) => {
    setMessagesLoading(true);
    try {
      const res = await staffFetch(`/api/bookings/${bookingId}/messages`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setMessages(Array.isArray(body.messages) ? body.messages : []);
        setMessagesArchived(Boolean(body.archived));
      }
    } finally {
      setMessagesLoading(false);
    }
  };

  const sendMessage = async (bookingId: string) => {
    const body = messageDraft.trim();
    if (!body || sendingMessage) return;
    setSendingMessage(true);
    try {
      const res = await staffFetch(`/api/bookings/${bookingId}/messages`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.archived) setMessagesArchived(true);
        toast.error(payload?.error || "Could not send the message");
        return;
      }
      setMessages((current) => [...current, payload.message]);
      setMessageDraft("");
    } finally {
      setSendingMessage(false);
    }
  };

  const handleLogout = async () => {
    await endTechSession();
    await supabase.auth.signOut().catch(() => undefined);
    setTechSession(null);
    setShouldAlert(false);
    setIncomingJob(null);
    knownAvailableIds.current = new Set();
    initialLoadComplete.current = false;
  };

  const acceptJob = async (bookingId: string) => {
    if (!techSession) return;
    try {
      // Get current location
      let techLat, techLon;
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject);
        });
        techLat = pos.coords.latitude;
        techLon = pos.coords.longitude;
      } catch (e) {
        console.warn("Geolocation failed, proceeding without distance check");
      }

      const res = await staffFetch(`/api/tech/jobs/${bookingId}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId,
          techId: techSession.id,
          mapId: techSession.mapId,
          techName: techSession.name,
          techLat,
          techLon
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.locked) {
          setOverrideMapId(techSession.mapId);
          setShowOverrideModal(true);
          toast.error("Technician Locked");
        } else {
          throw new Error(data.error || "Failed to accept job");
        }
        return;
      }
      
      // Accepting draws the route to the customer straight away, so the crew can
      // see the drive they will follow before they set off.
      const plan = data?.routePlan;
      if (plan?.distanceMiles) {
        setGivenRoute({
          distanceMiles: Number(plan.distanceMiles) || 0,
          durationSeconds: Number(plan.durationSeconds) || 0,
        });
      }

      toast.success(data.message || "Job assigned to you");
      setIncomingJob(null);
      setShowDashboard(true);
      fetchDeployments();
    } catch (err: any) {
      toast.error(err.message || "Could not assign job");
    }
  };

  // Auto-arrive is reversible: GPS drifts, and a tech driving past the address
  // should not have their on-site clock started by a bad fix.
  const undoArrival = async (bookingId: string) => {
    if (!techSession) return;
    try {
      const res = await staffFetch(`/api/tech/jobs/${bookingId}/undo-arrival`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId, techId: techSession.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not undo arrival");
      toast.success("Arrival undone — back to en route");
      fetchDeployments();
    } catch (err: any) {
      toast.error(err?.message || "Could not undo arrival");
    }
  };

  const beginRoute = async (bookingId: string) => {
    if (!techSession || startingRoute) return;
    setStartingRoute(true);
    try {
      const response = await staffFetch(`/api/tech/jobs/${bookingId}/en-route`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ techId: techSession.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(data.error || "You cannot head out to this job yet");
        return;
      }
      toast.success("On my way — the customer can watch your progress.");
      if (data?.routePlan?.geometry?.length) {
        setGivenRoute({
          distanceMiles: Number(data.routePlan.distanceMiles) || 0,
          durationSeconds: Number(data.routePlan.durationSeconds) || 0,
        });
      }
      fetchDeployments();
    } catch (error: any) {
      toast.error(error?.message || "Could not start the route");
    } finally {
      setStartingRoute(false);
    }
  };

  const arriveJob = async (
    bookingId: string,
    coords?: { latitude: number; longitude: number },
    silent = false
  ) => {
    if (!techSession || arrivalRequest.current === bookingId) return;
    arrivalRequest.current = bookingId;
    setArriving(true);

    try {
      let techLat = coords?.latitude;
      let techLon = coords?.longitude;

      if (techLat === undefined || techLon === undefined) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 10000,
            });
          });
          techLat = pos.coords.latitude;
          techLon = pos.coords.longitude;
        } catch {
          // Manual arrival is allowed when location permission is unavailable.
        }
      }

      const response = await staffFetch(`/api/tech/jobs/${bookingId}/arrive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingId, techId: techSession.id, techLat, techLon }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (!silent) toast.error(data.error || "Could not confirm arrival");
        return;
      }

      setArrivalDistance(data.distanceMiles ?? 0);
      if (silent) {
        toast.success("You're on site — arrival logged", {
          duration: 20000,
          action: { label: "Undo", onClick: () => void undoArrival(bookingId) },
        });
      } else {
        toast.success("Arrival confirmed. Start the install when you are ready.");
      }
      fetchDeployments();
    } catch (error: any) {
      if (!silent) toast.error(error?.message || "Could not confirm arrival");
    } finally {
      setArriving(false);
      arrivalRequest.current = null;
    }
  };

  // Geofence: while en route, watch the technician and log arrival as soon as they
  // are inside the shared arrival radius (~129 m). The undo toast above covers a
  // false positive from a passing drive-by or a bad fix.
  useEffect(() => {
    if (
      !activeJob ||
      activeJob.status !== "confirmed" ||
      activePhase === "arrived" ||
      !navigator.geolocation ||
      !activeJob.latitude ||
      !activeJob.longitude
    ) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        const distance = distanceMiles(
          lat,
          lon,
          Number(activeJob.latitude),
          Number(activeJob.longitude)
        );
        setArrivalDistance(distance);

        if (distance <= ARRIVAL_RADIUS_MILES && Date.now() - lastArrivalAttempt.current > AUTO_ARRIVE_RETRY_MS) {
          lastArrivalAttempt.current = Date.now();
          arriveJob(activeJob.id, { latitude: lat, longitude: lon }, true);
        }
      },
      (error) => console.warn("Geofence location unavailable:", error.message),
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 15000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [activeJob?.id, activeJob?.status, activePhase]);

  const handleOverride = async () => {
    setIsOverriding(true);
    try {
      const res = await staffFetch("/api/admin/staff/admin-override", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mapId: overrideMapId,
          overrideCode
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Override failed");

      toast.success("Lockout purged. You can now re-attempt assignment.");
      setShowOverrideModal(false);
      setOverrideCode("");
      fetchDeployments();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setIsOverriding(false);
    }
  };

  const startJob = async (bookingId: string) => {
    if (!techSession) return;
    try {
      const res = await staffFetch(`/api/tech/jobs/${bookingId}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId,
          techId: techSession.id
        }),
      });

      if (!res.ok) throw new Error("Failed to start job");
      
      toast.success("Installation started. Timer is now running.");
      fetchDeployments();
    } catch (err) {
      toast.error("Could not start installation");
    }
  };

  const completeJob = async () => {
    if (!techSession || !completingJob) return;
    setIsSubmittingCompletion(true);
    try {
      const res = await staffFetch(`/api/tech/jobs/${completingJob.id}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId: completingJob.id,
          techId: techSession.id,
          vehicleYear,
          vehicleMake,
          vehicleModel,
          installType,
          notes: completionNotes || null,
          signature: signature || null,
        }),
      });

      if (!res.ok) throw new Error("Failed to complete job");
      
      toast.success("Installation marked as complete");
      setCompletingJob(null);
      fetchDeployments();
    } catch (err) {
      toast.error("Could not complete installation");
    } finally {
      setIsSubmittingCompletion(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#050505] flex items-center justify-center">
        <Loader2 className="h-10 w-10 animate-spin text-primary" />
      </div>
    );
  }

  if (!techSession) {
    return (
      <div className="min-h-screen bg-[#050505] flex flex-col items-center justify-center p-6 font-sans dark-surface">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-card p-10 rounded-[2.5rem] border border-white/10 bg-black/40 backdrop-blur-xl w-full max-w-md space-y-8 shadow-2xl"
        >
          <div className="text-center space-y-3">
            <div className="h-20 w-20 bg-primary/10 rounded-3xl flex items-center justify-center mx-auto mb-4 border border-primary/20 shadow-inner">
              <Smartphone className="h-10 w-10 text-primary" />
            </div>
            <h1 className="text-4xl font-black uppercase italic tracking-tighter">Deployments <span className="text-primary">Hub</span></h1>
            <p className="text-[10px] font-black uppercase tracking-[0.4em] text-foreground/40">Authorized Technician Access Only</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-6">
            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-primary ml-1">MAP ID</Label>
              <div className="relative group">
                <Input 
                  value={mapIdInput}
                  onChange={(e) => setMapIdInput(e.target.value.toUpperCase())}
                  placeholder="MAPXXXXX"
                  className="h-14 bg-white/5 border-white/10 rounded-xl px-12 font-bold focus:border-primary/50 text-white"
                  required
                />
                <User className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-foreground/20 group-focus-within:text-primary transition-colors" />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-primary ml-1">Access Code</Label>
              <div className="relative group">
                <Input 
                  type="password"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="••••"
                  className="h-14 bg-white/5 border-white/10 rounded-xl px-12 text-center text-2xl tracking-[1em] font-black focus:border-primary/50 text-white"
                  required
                />
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-foreground/20 group-focus-within:text-primary transition-colors" />
              </div>
            </div>

            <Button 
              type="submit" 
              disabled={verifying}
              className="w-full h-16 blue-gradient text-white border-none rounded-2xl font-black uppercase tracking-widest text-sm shadow-xl shadow-primary/20 group overflow-hidden"
            >
              {verifying ? <Loader2 className="h-5 w-5 animate-spin" /> : "Authenticate Hub Session"}
            </Button>
          </form>

          <p className="text-[9px] text-center text-foreground/30 font-bold uppercase tracking-widest leading-relaxed">
            Session persistence: 10 Hours. MAP ID and Access Code required for deployment authorization.
          </p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] text-white dark-surface selection:bg-primary/30 pb-24">
      <audio ref={audioRef} src="/sounds/alert.mp3" />
      
      <header className="sticky top-0 z-50 bg-black/80 backdrop-blur-xl border-b border-white/5 p-4 md:p-6">
        <div className="mx-auto flex max-w-7xl min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="h-10 w-10 shrink-0 bg-primary/20 rounded-xl flex items-center justify-center border border-primary/30">
              <Bell className={`h-5 w-5 text-primary ${shouldAlert ? 'animate-bounce' : ''}`} />
            </div>
            <div>
              <h1 className="truncate text-xl font-black uppercase italic tracking-tighter">Deployments</h1>
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
                <span className="truncate text-[8px] font-black uppercase tracking-widest text-foreground/40">
                  Realtime Dispatch • 30s Fallback
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowNewJob(true)}
              title="New job"
              className="h-10 shrink-0 rounded-xl border-primary/30 bg-primary/10 px-3 text-primary hover:bg-primary/20"
            >
              <Plus className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline text-[10px] font-black uppercase tracking-widest">New Job</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push("/technician/tools")}
              className="h-10 border-primary/30 text-primary hover:bg-primary/10 rounded-xl text-[10px] font-black uppercase tracking-widest"
            >
              <Wrench className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline">Tech Tools</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => router.push("/technician")}
              className="h-10 border-white/10 hover:bg-white/5 rounded-xl text-[10px] font-black uppercase tracking-widest hidden md:flex"
            >
              <Banknote className="mr-2 h-4 w-4" />
              Payments
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setIsMuted(!isMuted)}
              className={`rounded-xl border border-white/5 ${isMuted ? 'text-red-400 bg-red-400/10' : 'text-primary bg-primary/10'}`}
            >
              {isMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </Button>
            
            <div className="hidden md:flex flex-col items-end mr-4">
              <span className="text-[10px] font-black uppercase tracking-widest text-primary">{techSession.name}</span>
              <span className="text-[8px] font-black uppercase tracking-widest text-foreground/40">{techSession.mapId}</span>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleLogout}
              className="h-10 border-white/10 hover:bg-white/5 rounded-xl text-[10px] font-black uppercase tracking-widest"
            >
              <LogOut className="h-4 w-4 md:mr-2" />
              <span className="hidden md:inline">Exit</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-4 md:p-8 space-y-12">
        {activeJob && activePhase === "en_route" &&
        (geo.state === "denied" || geo.state === "insecure" || geo.state === "unsupported") ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Crosshair className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-red-300">
                  Location is off
                </p>
                <p className="text-[11px] font-bold text-white/60">
                  The customer cannot see you move. Allow location on this device to share the
                  drive.
                </p>
              </div>
            </div>
            <Button
              onClick={() => void geo.request()}
              className="h-11 shrink-0 rounded-xl border-none bg-red-500 text-[10px] font-black uppercase tracking-widest text-white hover:bg-red-400"
            >
              Allow location
            </Button>
          </div>
        ) : null}
        {feedError && (
          <div
            role="alert"
            className="flex flex-col gap-4 rounded-3xl border border-red-500/30 bg-red-500/10 p-5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
              <div>
                <p className="text-sm font-black uppercase tracking-widest text-red-300">
                  Deployment feed unavailable
                </p>
                <p className="mt-1 text-xs font-medium text-foreground/70">{feedError}</p>
                <p className="mt-1 text-[10px] font-black uppercase tracking-widest text-foreground/40">
                  Showing the board as of {lastChecked.toLocaleTimeString()} — retry to refresh
                </p>
              </div>
            </div>
            <Button
              onClick={retryFeed}
              disabled={retryingFeed}
              className="h-11 shrink-0 rounded-xl border-none bg-red-500 text-white font-black uppercase tracking-widest text-[11px] hover:bg-red-400"
            >
              {retryingFeed ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Activity className="mr-2 h-4 w-4" />}
              Retry
            </Button>
          </div>
        )}
        {/* Alerts Section (Available) */}
        <section className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Activity className="h-5 w-5 text-red-500 animate-pulse" />
              <h2 className="text-lg font-black uppercase italic tracking-widest text-red-500">
                Available Deployments <span className="bg-red-500/10 px-2 py-0.5 rounded ml-2">{availableDeployments.length}</span>
              </h2>
            </div>
          </div>

          {availableDeployments.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              <AnimatePresence>
                {availableDeployments.map((b) => (
                  <motion.div
                    key={b.id}
                    layout
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    className="glass-card rounded-3xl border border-red-500/20 bg-red-500/5 p-6 space-y-6 shadow-xl relative overflow-hidden"
                  >
                    <div className="absolute top-0 right-0 p-2">
                       <div className="bg-red-500 text-white text-[8px] font-black px-2 py-1 rounded uppercase tracking-widest">Unassigned</div>
                    </div>

                    <div className="space-y-4">
                      <div className="flex items-start gap-4">
                        <div className="h-12 w-12 rounded-2xl bg-white/5 flex items-center justify-center shrink-0 border border-white/10">
                          <User className="h-6 w-6 text-foreground/60" />
                        </div>
                        <div>
                          <h3 className="text-xl font-black italic uppercase leading-none">{b.customer_legal_name}</h3>
                          <p className="text-[10px] font-bold text-foreground/40 uppercase tracking-tighter mt-1 italic">Prefer: {b.customer_preferred_name}</p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div className="bg-white/5 p-3 rounded-xl border border-white/5">
                          <p className="text-[8px] font-black uppercase tracking-widest text-primary mb-1">Vehicle</p>
                          <p className="text-[10px] font-bold uppercase truncate">{b.vehicle?.year || 'N/A'} {b.vehicle?.make || ''}</p>
                        </div>
                        <div className="bg-white/5 p-3 rounded-xl border border-white/5">
                          <p className="text-[8px] font-black uppercase tracking-widest text-primary mb-1">Window</p>
                          <p className="text-[10px] font-bold uppercase truncate">{new Date(b.booking_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</p>
                          <p className="text-[9px] text-primary font-black uppercase truncate">{b.scheduled_time}</p>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-2">
                         <div className="flex items-center gap-2">
                            <Wrench className="h-3 w-3 text-primary" />
                            <span className="text-[10px] font-black uppercase tracking-widest">{b.service?.name || 'Standard Service'}</span>
                         </div>
                         <div className="flex items-center gap-2">
                            <MapPin className="h-3 w-3 text-foreground/40" />
                            <span className="text-[10px] font-bold text-foreground/60">{b.address?.city || 'Location Pending'}, {b.address?.state || ''}</span>
                         </div>
                      </div>
                    </div>

                    <Button
                      onClick={() => acceptJob(b.id)}
                      className="w-full h-14 blue-gradient text-white border-none rounded-2xl font-black uppercase tracking-widest text-xs shadow-lg shadow-primary/20"
                    >
                      Accept & Go En Route
                      <ChevronRight className="ml-2 h-4 w-4" />
                    </Button>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          ) : (
            <div className="bg-white/5 border border-dashed border-white/10 rounded-3xl p-20 text-center">
               <Info className="h-8 w-8 text-foreground/10 mx-auto mb-4" />
               <p className="text-xs font-black uppercase tracking-[0.3em] text-foreground/20">No pending deployments</p>
            </div>
          )}
        </section>
      </main>

      {/* New Deployment Pop-up */}
      {showLiveMap && activeJob && (
        <TechLiveMapModal bookingId={activeJob.id} onClose={() => setShowLiveMap(false)} />
      )}

      {/* Incoming internet calls from the customer while the drive is live. */}
      {activeJob && activeJob.status === "confirmed" && activePhase !== "arrived" && activePhase !== "in_progress" && (
        <IncomingCallHost
          bookingId={activeJob.id}
          authorized={staffFetch}
          peerLabel={activeJob.customer_preferred_name || activeJob.customer_legal_name || "The customer"}
        />
      )}

      {/* Customer messages: live while driving, archived on arrival. */}
      <Dialog
        open={messagesOpen}
        onOpenChange={(open) => setMessagesOpen(open)}
      >
        <DialogContent className="bg-[#0a0a0a] border-white/10 text-white rounded-[2rem] max-w-lg p-0 overflow-hidden">
          <div className="border-b border-white/10 px-6 py-4">
            <DialogTitle className="text-lg font-black uppercase italic tracking-tighter">
              Customer <span className="text-primary">Messages</span>
            </DialogTitle>
            <DialogDescription className="text-[9px] font-black uppercase tracking-widest text-foreground/40">
              {messagesArchived ? "Arrived — chat archived" : "Open until you arrive"}
            </DialogDescription>
          </div>
          <div className="max-h-72 space-y-2 overflow-y-auto px-6 py-4">
            {messagesLoading ? (
              <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-white/40">
                <Loader2 className="h-3 w-3 animate-spin" /> Loading
              </p>
            ) : messages.length === 0 ? (
              <p className="text-[11px] text-white/40">No messages yet.</p>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-[12px] ${
                    message.sender_role === "tech"
                      ? "ml-auto bg-primary text-primary-foreground"
                      : "bg-white/10 text-white/85"
                  }`}
                >
                  <p className="text-[8px] font-black uppercase tracking-widest opacity-60">
                    {message.sender_role === "tech"
                      ? "You"
                      : message.sender_role === "office"
                        ? "Office"
                        : message.sender_name || "Customer"}
                  </p>
                  {parseVoiceBody(message.body) ? (
                    <VoiceNote
                      bookingId={activeJob?.id || ""}
                      body={message.body}
                      authorized={staffFetch}
                      mine={message.sender_role === "tech"}
                    />
                  ) : (
                    <p className="mt-0.5 whitespace-pre-wrap">{message.body}</p>
                  )}
                </div>
              ))
            )}
          </div>
          {!messagesArchived && activeJob ? (
            <form
              className="flex items-center gap-2 border-t border-white/10 p-3"
              onSubmit={(event) => {
                event.preventDefault();
                void sendMessage(activeJob.id);
              }}
            >
              <Input
                value={messageDraft}
                onChange={(event) => setMessageDraft(event.target.value)}
                placeholder="Reply to the customer"
                className="h-11 flex-1 rounded-xl border-white/10 bg-white/5"
              />
              {/* The same push-to-talk as the customer's map, back to them. */}
              <WalkieTalkie bookingId={activeJob.id} authorized={staffFetch} />
              <Button
                type="submit"
                disabled={sendingMessage || !messageDraft.trim()}
                className="h-11 blue-gradient text-white px-5 rounded-xl font-black uppercase text-[10px]"
              >
                {sendingMessage ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send"}
              </Button>
            </form>
          ) : (
            <p className="border-t border-white/10 px-6 py-3 text-[9px] font-black uppercase tracking-widest text-white/30">
              This chat is archived with the job.
            </p>
          )}
        </DialogContent>
      </Dialog>

      <NewJobDialog
        open={showNewJob}
        onOpenChange={setShowNewJob}
        onCreated={() => { void fetchDeployments(); }}
      />

      <Dialog open={!!incomingJob} onOpenChange={(open) => !open && setIncomingJob(null)}>
        <DialogContent className="bg-[#0a0a0a] border-red-500/30 text-white rounded-[2rem] max-w-lg p-0 overflow-hidden">
          <div className="bg-red-500/15 p-6 border-b border-red-500/20 flex items-center gap-4">
            <div className="h-12 w-12 rounded-2xl bg-red-500/20 border border-red-500/30 flex items-center justify-center">
              <Radio className="h-6 w-6 text-red-400 animate-pulse" />
            </div>
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.25em] text-red-400">Incoming deployment</p>
              <h2 className="text-2xl font-black italic uppercase tracking-tighter">{incomingJob?.customer_legal_name || 'New job'}</h2>
            </div>
          </div>
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <p className="text-[8px] font-black uppercase tracking-widest text-primary">Window</p>
                <p className="mt-1 text-xs font-bold uppercase">
                  {incomingJob?.booking_date
                    ? new Date(incomingJob.booking_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    : 'TBD'}
                </p>
                <p className="text-[10px] font-black uppercase text-primary">{incomingJob?.scheduled_time}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <p className="text-[8px] font-black uppercase tracking-widest text-primary">Vehicle</p>
                <p className="mt-1 text-xs font-bold uppercase">
                  {incomingJob?.vehicle?.year} {incomingJob?.vehicle?.make} {incomingJob?.vehicle?.model}
                </p>
              </div>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/5 p-4 space-y-2">
              <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest">
                <Wrench className="h-3 w-3 text-primary" /> {incomingJob?.service?.name || 'Mobile installation'}
              </p>
              <p className="flex items-center gap-2 text-[10px] font-bold text-white/60">
                <MapPin className="h-3 w-3 text-primary" />
                {incomingJob?.service_address || incomingJob?.address?.city || 'Location pending'}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <Button variant="outline" onClick={() => setIncomingJob(null)} className="h-14 rounded-2xl border-white/10 font-black uppercase tracking-widest text-[10px]">
                Pass
              </Button>
              <Button
                onClick={() => {
                  const id = incomingJob?.id;
                  setIncomingJob(null);
                  if (id) acceptJob(id);
                }}
                className="h-14 blue-gradient text-white border-none rounded-2xl font-black uppercase tracking-widest text-[10px]"
              >
                Accept & Go En Route
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Completion Dialog */}
      <Dialog open={!!completingJob} onOpenChange={(o) => !o && setCompletingJob(null)}>
        <DialogContent style={{ color: "#ffffff" }} className="bg-[#0a0a0a] border-white/10 text-white dark-surface rounded-[2rem] max-w-lg p-8">
          <DialogHeader>
            <DialogTitle className="text-2xl font-black uppercase italic tracking-tighter">
              Complete <span className="text-primary">Installation</span>
            </DialogTitle>
            <DialogDescription className="text-foreground/40 text-[10px] font-black uppercase tracking-widest">
              Review and finalize the deployment details for {completingJob?.customer_legal_name}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-6">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-primary">Vehicle Year</Label>
                <Input 
                  value={vehicleYear}
                  onChange={(e) => setVehicleYear(e.target.value)}
                  placeholder="2024"
                  className="bg-white/5 border-white/10 rounded-xl"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-[10px] font-black uppercase tracking-widest text-primary">Vehicle Make</Label>
                <Input 
                  value={vehicleMake}
                  onChange={(e) => setVehicleMake(e.target.value)}
                  placeholder="Toyota"
                  className="bg-white/5 border-white/10 rounded-xl"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-primary">Vehicle Model</Label>
              <Input 
                value={vehicleModel}
                onChange={(e) => setVehicleModel(e.target.value)}
                placeholder="Camry TRD"
                className="bg-white/5 border-white/10 rounded-xl"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-primary">Installation Type</Label>
              <select 
                value={installType}
                onChange={(e) => setInstallType(e.target.value)}
                className="w-full h-10 px-3 bg-white/5 border border-white/10 rounded-xl text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-primary/50"
              >
                <option value="" disabled className="bg-black">Select Type...</option>
                <option value="Headunit" className="bg-black">Headunit / Multimedia</option>
                <option value="Security" className="bg-black">Security / Alarm</option>
                <option value="Remote Start" className="bg-black">Remote Start</option>
                <option value="Audio System" className="bg-black">Full Audio System</option>
                <option value="Speakers" className="bg-black">Speaker Replacement</option>
                <option value="Marine" className="bg-black">Marine Audio</option>
                <option value="Other" className="bg-black">Other Specialty</option>
              </select>
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-primary">
                Work notes
              </Label>
              <textarea
                value={completionNotes}
                onChange={(e) => setCompletionNotes(e.target.value)}
                rows={3}
                placeholder="What was installed, anything the customer should know"
                className="w-full resize-none rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm font-medium text-white placeholder:text-white/25 focus:outline-none focus:ring-2 focus:ring-primary/50"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-primary">
                Customer signature
              </Label>
              <SignaturePad value={signature} onChange={setSignature} />
              <p className="text-[9px] font-bold uppercase tracking-widest text-foreground/30">
                Optional — captured with the job record, never sent anywhere else
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setCompletingJob(null)}
              className="rounded-xl border-white/10 font-black uppercase text-[10px]"
            >
              Cancel
            </Button>
            <Button
              onClick={completeJob}
              disabled={isSubmittingCompletion || !vehicleYear || !vehicleMake || !vehicleModel || !installType}
              className="blue-gradient text-white rounded-xl font-black uppercase text-[10px] px-8"
            >
              {isSubmittingCompletion ? <Loader2 className="h-4 w-4 animate-spin" /> : "Finalize & Release"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <footer className="max-w-7xl mx-auto p-8 border-t border-white/5">
         <div className="flex flex-col md:flex-row justify-between items-center gap-4 text-[8px] font-black uppercase tracking-[0.5em] text-foreground/20">
            <span>MAPmobile • Deployment Notification Hub v2.5</span>
            <div className="flex gap-4">
             <span>System Secure</span>
             <span>{new Date().getFullYear()} ©</span>
          </div>
       </div>
      </footer>

      {/* Sticky Information Bar */}
      <div 
        onClick={() => setShowDashboard(true)}
        className="fixed bottom-0 left-0 right-0 h-20 bg-black/90 backdrop-blur-2xl border-t border-white/10 px-6 flex items-center justify-between z-[60] cursor-pointer hover:bg-black/80 transition-all active:scale-[0.98]"
      >
        <div className="flex items-center gap-4">
          <div className="h-10 w-10 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
            <UserCheck className="h-5 w-5 text-primary" />
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">{techSession.name}</p>
            <p className="text-[12px] font-bold text-white/40">{techSession.mapId}</p>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="hidden md:flex flex-col items-end">
            <p className="text-[8px] font-black uppercase tracking-widest text-white/30">Current Status</p>
            <p className={`text-[10px] font-black uppercase tracking-widest ${
              techProfile?.tech_status === 'available' ? 'text-green-500' :
              techProfile?.tech_status === 'en_route' ? 'text-amber-500' :
              techProfile?.tech_status === 'deployed' ? 'text-blue-500' :
              'text-foreground/40'
            }`}>
              {techProfile?.tech_status || 'Inactive'}
            </p>
          </div>
          <div className={`h-12 px-6 rounded-2xl flex items-center justify-center border font-black uppercase tracking-widest text-[10px] ${
            techProfile?.tech_status === 'available' ? 'bg-green-500/10 border-green-500/20 text-green-500' :
            techProfile?.tech_status === 'en_route' ? 'bg-amber-500/10 border-amber-500/20 text-amber-500' :
            techProfile?.tech_status === 'deployed' ? 'bg-blue-500/10 border-blue-500/20 text-blue-500' :
            'bg-white/5 border-white/10 text-white/40'
          }`}>
            {techProfile?.tech_status === 'en_route'
              ? 'En Route'
              : techProfile?.tech_status === 'deployed'
                ? 'Active Deployment'
                : 'Tap to View Dashboard'}
          </div>
        </div>
      </div>

      {/* Deployment Dashboard Slide-up */}
      <AnimatePresence>
        {showDashboard && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowDashboard(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[70]"
            />
            <motion.div 
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              style={{ color: "#ffffff" }} className="fixed bottom-0 left-0 right-0 max-h-[90vh] overflow-y-auto rounded-t-[2.5rem] border-t border-white/10 bg-[#0a0a0a] text-white dark-surface shadow-2xl z-[80]"
            >
              <div className="sticky top-0 bg-[#0a0a0a]/80 backdrop-blur-md p-6 border-b border-white/5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 bg-primary/20 rounded-xl flex items-center justify-center">
                    <Activity className="h-5 w-5 text-primary" />
                  </div>
                  <h2 className="text-xl font-black uppercase italic tracking-tighter">Tech <span className="text-primary">Dashboard</span></h2>
                </div>
                <Button variant="ghost" size="icon" onClick={() => setShowDashboard(false)} className="rounded-full bg-white/5">
                  <LogOut className="h-5 w-5 rotate-90" />
                </Button>
              </div>

              <div className="p-8 space-y-8 pb-32">
                {activeJob ? (
                  <div className="space-y-6">
                    <div className="flex items-center justify-between">
                      <div className={`px-4 py-1.5 rounded-full border ${
                        activePhase === 'arrived'
                          ? 'bg-green-500/10 border-green-500/20'
                          : activePhase === 'in_progress'
                            ? 'bg-blue-500/10 border-blue-500/20'
                            : 'bg-amber-500/10 border-amber-500/20'
                      }`}>
                        <span className={`text-[10px] font-black uppercase tracking-widest ${
                          activePhase === 'arrived'
                            ? 'text-green-500'
                            : activePhase === 'in_progress'
                              ? 'text-blue-500'
                              : 'text-amber-500'
                        }`}>
                          {activePhase === 'arrived'
                            ? 'On Site · Arrived'
                            : activePhase === 'in_progress'
                              ? 'Installation Live'
                              : 'En Route'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-foreground/40">
                        <Clock className="h-4 w-4" />
                        <span className="text-[10px] font-black uppercase tracking-widest">
                          {activePhase === 'in_progress'
                            ? `Active Timer: ${activeJob.elapsed_time || 0}m`
                            : arrivalDistance !== null
                              ? `${arrivalDistance.toFixed(2)} mi to site`
                              : 'Location pending'}
                        </span>
                      </div>
                    </div>

                    <div className="glass-card rounded-[2rem] border border-white/10 bg-white/5 p-8 space-y-6">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                        <div className="space-y-2">
                          <p className="text-[10px] font-black uppercase tracking-widest text-primary">Customer Name</p>
                          <h3 className="text-3xl font-black italic uppercase tracking-tighter">{activeJob.customer_legal_name}</h3>
                          <div className="flex items-center gap-2 text-foreground/40 text-[10px] font-bold uppercase">
                            <Smartphone className="h-3 w-3" />
                            {activeJob.tech_contact_phone}
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-2">
                          <div className={`px-4 py-2 rounded-xl border font-black uppercase tracking-widest text-[10px] ${
                            activeJob.payment_status === 'paid' ? 'bg-green-500/10 border-green-500/20 text-green-500' : 'bg-red-500/10 border-red-500/20 text-red-500 animate-pulse'
                          }`}>
                            {activeJob.payment_status === 'paid' ? 'Paid' : 'Unpaid - Collect Payment'}
                          </div>
                          {activeJob.payment_status !== 'paid' && (
                            <p className="text-[9px] font-black uppercase tracking-widest text-red-500 text-right">Persistent Alert: Pay on Arrival</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="p-4 rounded-2xl bg-white/5 border border-white/5 space-y-1">
                          <p className="text-[8px] font-black uppercase tracking-widest text-primary">Service</p>
                          <p className="text-xs font-bold uppercase">{activeJob.service?.name}</p>
                        </div>
                        <div className="p-4 rounded-2xl bg-white/5 border border-white/5 space-y-1">
                          <p className="text-[8px] font-black uppercase tracking-widest text-primary">Vehicle</p>
                          <p className="text-xs font-bold uppercase">{activeJob.vehicle?.year} {activeJob.vehicle?.make} {activeJob.vehicle?.model}</p>
                        </div>
                        <div className="p-4 rounded-2xl bg-white/5 border border-white/5 space-y-1">
                          <p className="text-[8px] font-black uppercase tracking-widest text-primary">Address</p>
                          <p className="text-xs font-bold uppercase truncate">{activeAddress || 'Address pending'}</p>
                        </div>
                      </div>

                      <div className="pt-4 space-y-3">
                        <Button
                          onClick={() => setShowLiveMap(true)}
                          variant="outline"
                          className="w-full h-14 border-primary/30 bg-primary/10 rounded-2xl font-black uppercase tracking-widest text-[10px] text-primary"
                        >
                          <MapPin className="mr-2 h-4 w-4" />
                          Live Map
                        </Button>
                        <Button
                          onClick={() => {
                            setMessagesOpen(true);
                            void loadMessages(activeJob.id);
                          }}
                          variant="outline"
                          className="w-full h-12 border-white/15 rounded-2xl font-black uppercase tracking-widest text-[10px]"
                        >
                          <Bell className="mr-2 h-4 w-4" />
                          Customer messages
                        </Button>
                        {activeJob.status === 'confirmed' && activePhase === 'accepted' ? (
                          <div className="space-y-3">
                            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                              <CalendarClock className="h-5 w-5 text-primary" />
                              <div className="flex-1">
                                <p className="text-[9px] font-black uppercase tracking-widest text-primary">Scheduled</p>
                                <p className="text-[11px] font-bold text-white/60">
                                  {activeJob.booking_date
                                    ? new Date(activeJob.booking_date).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
                                    : 'Date to be confirmed'}
                                  {activeJob.scheduled_time ? ` at ${activeJob.scheduled_time}` : ''}
                                </p>
                              </div>
                            </div>
                            <Button
                              onClick={() => beginRoute(activeJob.id)}
                              disabled={startingRoute || !routeDecision?.allowed}
                              className="w-full h-14 blue-gradient text-white border-none rounded-2xl font-black uppercase tracking-widest text-[10px] disabled:opacity-50"
                            >
                              {startingRoute ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Navigation className="mr-2 h-4 w-4" />}
                              {routeDecision?.allowed ? 'On my way' : 'Opens on the day'}
                            </Button>
                            {!routeDecision?.allowed ? (
                              <p className="text-center text-[9px] font-black uppercase tracking-widest text-white/30">
                                {routeDecision?.reason ?? 'This job is not due yet.'}
                              </p>
                            ) : null}
                          </div>
                        ) : activeJob.status === 'confirmed' && activePhase !== 'arrived' ? (
                          <>
                            <LocationPermissionCard
                              state={geo.state}
                              platform={geo.platform}
                              request={geo.request}
                              distanceMiles={arrivalDistance}
                              arrivalRadiusMiles={ARRIVAL_BUTTON_RADIUS_MILES}
                              onGranted={() => void fetchDeployments()}
                            />
                            {givenRoute ? (
                              <p className="text-center text-[9px] font-black uppercase tracking-widest text-white/35">
                                Route set · {describePlan(givenRoute)}
                              </p>
                            ) : null}
                            <div className="grid grid-cols-2 gap-3">
                              <Button asChild variant="outline" className="h-14 border-white/10 rounded-2xl font-black uppercase tracking-widest text-[10px]">
                                <a href={navigationUrl} target="_blank" rel="noreferrer">
                                  <Navigation className="mr-2 h-4 w-4" />
                                  Navigate
                                </a>
                              </Button>
                              <Button
                                onClick={() => arriveJob(activeJob.id)}
                                disabled={arriving}
                                className="h-14 blue-gradient text-white border-none rounded-2xl font-black uppercase tracking-widest text-[10px]"
                              >
                                {arriving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MapPin className="mr-2 h-4 w-4" />}
                                I&apos;ve Arrived
                              </Button>
                            </div>
                          </>
                        ) : activeJob.status === 'confirmed' ? (
                          <Button 
                            onClick={() => startJob(activeJob.id)}
                            className="w-full h-16 blue-gradient text-white border-none rounded-2xl font-black uppercase tracking-widest text-sm shadow-xl shadow-primary/20"
                          >
                            <Play className="mr-2 h-5 w-5" />
                            Start Install
                          </Button>
                        ) : (
                          <Button 
                            onClick={() => {
                              setCompletingJob(activeJob);
      setCompletionNotes("");
      setSignature(null);
                              setShowDashboard(false);
                            }}
                            className="w-full h-16 bg-green-600 hover:bg-green-500 text-white border-none rounded-2xl font-black uppercase tracking-widest text-sm shadow-xl shadow-green-500/20"
                          >
                            <CheckCircle2 className="mr-2 h-5 w-5" />
                            Complete Install
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-20 space-y-4">
                    <div className="h-20 w-20 bg-white/5 rounded-full flex items-center justify-center mx-auto border border-dashed border-white/10">
                      <Timer className="h-8 w-8 text-foreground/20" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-xl font-black uppercase italic tracking-tighter text-foreground/40">
                        {feedError ? "Board Unavailable" : "No Active Deployment"}
                      </h3>
                      {feedError ? (
                        <>
                          <p className="text-[10px] font-black uppercase tracking-widest text-amber-400/80">
                            Could not load your deployments
                          </p>
                          <button
                            onClick={retryFeed}
                            disabled={retryingFeed}
                            className="mt-2 text-[10px] font-black uppercase tracking-widest text-primary underline underline-offset-4 disabled:opacity-50"
                          >
                            {retryingFeed ? "Retrying…" : "Retry"}
                          </button>
                        </>
                      ) : (
                        <p className="text-[10px] font-black uppercase tracking-widest text-foreground/20">Accept a job from the hub to begin</p>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <h4 className="text-[10px] font-black uppercase tracking-[0.3em] text-primary">System Information</h4>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/5">
                      <p className="text-[8px] font-black uppercase tracking-widest text-white/30 mb-1">Tech ID</p>
                      <p className="text-[10px] font-bold text-white">{techSession.mapId}</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/5">
                      <p className="text-[8px] font-black uppercase tracking-widest text-white/30 mb-1">Last Sync</p>
                      <p className="text-[10px] font-bold text-white">{lastChecked.toLocaleTimeString()}</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/5">
                      <p className="text-[8px] font-black uppercase tracking-widest text-white/30 mb-1">Alert Mode</p>
                      <p className={`text-[10px] font-bold ${isMuted ? 'text-red-400' : 'text-green-500'}`}>{isMuted ? 'SILENT' : 'ACTIVE'}</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-white/5 border border-white/5">
                      <p className="text-[8px] font-black uppercase tracking-widest text-white/30 mb-1">Hub Version</p>
                      <p className="text-[10px] font-bold text-white">v3.0.4</p>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Double Verification Completion Overlay */}
      <AnimatePresence>
        {showCompletionDoubleCheck && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/95 backdrop-blur-xl"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative w-full max-w-md bg-[#0a0a0a] border border-white/10 rounded-[2.5rem] p-10 space-y-8 shadow-2xl"
            >
              <div className="text-center space-y-3">
                <div className="h-20 w-20 bg-green-500/10 rounded-3xl flex items-center justify-center mx-auto mb-4 border border-green-500/20 shadow-inner">
                  <Shield className="h-10 w-10 text-green-500" />
                </div>
                <h2 className="text-3xl font-black uppercase italic tracking-tighter">Double <span className="text-green-500">Verification</span></h2>
                <p className="text-[10px] font-black uppercase tracking-[0.3em] text-foreground/40">Enter Access Code Twice to Finalize</p>
              </div>

              <div className="space-y-6">
                <div className="space-y-2">
                  <Label className="text-[10px] font-black uppercase tracking-widest text-green-500 ml-1">Primary Entry</Label>
                  <div className="relative group">
                    <Input 
                      type="password"
                      value={verificationCode1}
                      onChange={(e) => setVerificationCode1(e.target.value)}
                      placeholder="••••"
                      className="h-14 bg-white/5 border-white/10 rounded-xl px-12 text-center text-2xl tracking-[1em] font-black focus:border-green-500/50 text-white"
                      autoFocus
                    />
                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-foreground/20 group-focus-within:text-green-500 transition-colors" />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-[10px] font-black uppercase tracking-widest text-green-500 ml-1">Confirmation Entry</Label>
                  <div className="relative group">
                    <Input 
                      type="password"
                      value={verificationCode2}
                      onChange={(e) => setVerificationCode2(e.target.value)}
                      placeholder="••••"
                      className="h-14 bg-white/5 border-white/10 rounded-xl px-12 text-center text-2xl tracking-[1em] font-black focus:border-green-500/50 text-white"
                    />
                    <CheckCircle className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-foreground/20 group-focus-within:text-green-500 transition-colors" />
                  </div>
                </div>

                <div className="flex gap-4">
                  <Button 
                    variant="outline"
                    onClick={() => {
                      setShowCompletionDoubleCheck(false);
                      setVerificationCode1("");
                      setVerificationCode2("");
                    }}
                    className="flex-1 h-14 border-white/10 rounded-xl font-black uppercase tracking-widest text-[10px]"
                  >
                    Back
                  </Button>
                  <Button 
                    onClick={async () => {
                      if (verificationCode1 !== verificationCode2) {
                        toast.error("Access codes do not match");
                        return;
                      }
                      // Proceed to finalize
                      completeJob();
                      setShowCompletionDoubleCheck(false);
                      setVerificationCode1("");
                      setVerificationCode2("");
                    }}
                    disabled={!verificationCode1 || !verificationCode2 || verificationCode1 !== verificationCode2}
                    className="flex-[2] h-14 bg-green-600 hover:bg-green-500 text-white border-none rounded-xl font-black uppercase tracking-widest text-[10px] shadow-xl shadow-green-500/20"
                  >
                    Verify & Complete
                  </Button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Admin Override Modal */}
      <Dialog open={showOverrideModal} onOpenChange={setShowOverrideModal}>
        <DialogContent className="bg-[#0a0a0a] border-white/10 text-white rounded-[2rem] max-w-md p-8">
          <DialogHeader>
            <DialogTitle className="text-2xl font-black uppercase italic tracking-tighter">
              Admin <span className="text-red-500">Override</span>
            </DialogTitle>
            <DialogDescription className="text-foreground/40 text-[10px] font-black uppercase tracking-widest">
              Manual bypass required for Technician Lockout
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-6">
            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-red-500 ml-1">Technician MAP ID</Label>
              <Input 
                value={overrideMapId}
                onChange={(e) => setOverrideMapId(e.target.value.toUpperCase())}
                placeholder="MAPXXXXX"
                className="h-12 bg-white/5 border-white/10 rounded-xl px-4 font-bold focus:border-red-500/50 text-white"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-[10px] font-black uppercase tracking-widest text-red-500 ml-1">Admin Override Code</Label>
              <div className="relative group">
                <Input 
                  type="password"
                  value={overrideCode}
                  onChange={(e) => setOverrideCode(e.target.value)}
                  placeholder="••••••••"
                  className="h-12 bg-white/5 border-white/10 rounded-xl px-10 text-center text-xl font-black focus:border-red-500/50 text-white tracking-widest"
                />
                <Shield className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-foreground/20 group-focus-within:text-red-500 transition-colors" />
              </div>
            </div>

            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex items-start gap-3">
               <AlertTriangle className="h-4 w-4 text-red-500 shrink-0 mt-0.5" />
               <p className="text-[8px] font-bold text-red-500/80 uppercase leading-relaxed tracking-wider">
                 Overrides are logged for audit purposes. This action will purge the 20-minute lockout and reset the transition timer.
               </p>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowOverrideModal(false)}
              className="rounded-xl border-white/10 font-black uppercase text-[10px] flex-1"
            >
              Cancel
            </Button>
            <Button
              onClick={handleOverride}
              disabled={isOverriding || !overrideMapId || !overrideCode}
              className="bg-red-600 hover:bg-red-500 text-white rounded-xl font-black uppercase text-[10px] px-8 flex-[2]"
            >
              {isOverriding ? <Loader2 className="h-4 w-4 animate-spin" /> : "Purge Lockout"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

