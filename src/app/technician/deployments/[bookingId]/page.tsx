"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Car,
  CheckCircle2,
  Loader2,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  Radio,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { staffFetch } from "@/lib/staff-fetch";
import { useTechLocationBeacon } from "@/lib/use-tech-location-beacon";
import { formatCountdown, secondsUntil, type TechJobPayload } from "@/lib/tech-tracking";
import { TechJobMap } from "@/components/technician/TechJobMap";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const JOB_POLL_MS = 5_000;

type Session = { id: string; name: string; mapId?: string; expiresAt: number };

const ACTION_LABEL: Record<string, string> = {
  en_route: "Arrived on site",
  arrived: "Start installation",
  in_progress: "Complete installation",
};

export default function TechJobPage() {
  const params = useParams<{ bookingId: string }>();
  const bookingId = String(params?.bookingId || "");
  const router = useRouter();

  const [session, setSession] = useState<Session | null>(null);
  const [job, setJob] = useState<TechJobPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [showComplete, setShowComplete] = useState(false);
  const [vehicleYear, setVehicleYear] = useState("");
  const [vehicleMake, setVehicleMake] = useState("");
  const [vehicleModel, setVehicleModel] = useState("");
  const [installType, setInstallType] = useState("");

  // The hub writes this session; without it there is nothing to authenticate the
  // staff routes with, so send the crew back to the hub to sign in.
  useEffect(() => {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem("tech_auth_session") : null;
    if (!raw) {
      router.replace("/technician/deployments");
      return;
    }
    try {
      const parsed = JSON.parse(raw) as Session;
      if (!parsed?.id || Number(parsed.expiresAt) < Date.now()) {
        router.replace("/technician/deployments");
        return;
      }
      setSession(parsed);
    } catch {
      router.replace("/technician/deployments");
    }
  }, [router]);

  const load = useCallback(async () => {
    if (!bookingId) return;
    try {
      const res = await staffFetch(`/api/tech/job/${bookingId}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load this job");
      setJob(data as TechJobPayload);
      setError(null);
    } catch (err: any) {
      setError(err?.message || "Could not load this job");
    }
  }, [bookingId]);

  useEffect(() => {
    if (!session) return;
    void load();
    const timer = window.setInterval(() => void load(), JOB_POLL_MS);
    return () => window.clearInterval(timer);
  }, [session, load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  // Report position only while driving; the customer map stops moving once on site.
  useTechLocationBeacon(bookingId, job?.phase === "en_route" && !job?.arrived);

  const countdown = secondsUntil(job?.arrivalAt, now);
  const navigateUrl = useMemo(
    () =>
      job?.destination.label
        ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(job.destination.label)}`
        : "https://www.google.com/maps",
    [job?.destination.label]
  );

  const withPosition = async (): Promise<{ techLat?: number; techLon?: number }> => {
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10_000,
        })
      );
      return { techLat: pos.coords.latitude, techLon: pos.coords.longitude };
    } catch {
      return {};
    }
  };

  const post = async (path: string, body: Record<string, unknown>) => {
    const res = await staffFetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Action failed");
    return data;
  };

  const handleAdvance = async () => {
    if (!job || !session) return;
    setBusy(true);
    try {
      if (job.phase === "en_route") {
        const coords = await withPosition();
        await post("/api/admin/staff/arrive-job", { bookingId, techId: session.id, ...coords });
        toast.success("Arrival confirmed — the customer sees you on site");
      } else if (job.phase === "arrived") {
        await post("/api/admin/staff/start-job", { bookingId, techId: session.id });
        toast.success("Installation started");
      } else if (job.phase === "in_progress") {
        setShowComplete(true);
      }
      await load();
    } catch (err: any) {
      toast.error(err?.message || "Action failed");
    } finally {
      setBusy(false);
    }
  };

  const handleComplete = async () => {
    if (!job || !session) return;
    setBusy(true);
    try {
      await post("/api/admin/staff/complete-job", {
        bookingId,
        techId: session.id,
        vehicleYear,
        vehicleMake,
        vehicleModel,
        installType,
      });
      toast.success("Installation complete");
      setShowComplete(false);
      await load();
    } catch (err: any) {
      toast.error(err?.message || "Could not complete the job");
    } finally {
      setBusy(false);
    }
  };

  const phase = job?.phase ?? "en_route";

  return (
    <div className="min-h-screen bg-background pb-28">
      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/10 bg-background/90 px-4 py-3 backdrop-blur-xl">
        <button
          type="button"
          onClick={() => router.push("/technician/deployments")}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 text-foreground/70"
          aria-label="Back to deployment hub"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[9px] font-black uppercase tracking-widest text-primary/80">
            {job?.phaseLabel || "Live job"}
          </p>
          <h1 className="truncate text-sm font-black uppercase tracking-tight">
            {job?.customer.name || "Assigned job"}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 text-foreground/60"
          aria-label="Refresh job"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-4 p-4">
        {error && !job && (
          <div className="rounded-2xl border border-amber-400/25 bg-amber-400/5 p-4 text-xs font-bold uppercase tracking-widest text-amber-300/80">
            {error}
          </div>
        )}

        {!job && !error && (
          <div className="flex items-center gap-3 rounded-2xl border border-white/10 px-4 py-6 text-xs font-bold uppercase tracking-widest text-foreground/50">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            Loading live job
          </div>
        )}

        {job && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-primary/25 bg-primary/[0.07] p-4">
                <p className="text-[9px] font-black uppercase tracking-widest text-primary/80">
                  {job.arrived ? "Status" : "Arriving in"}
                </p>
                <p className="mt-1 text-3xl font-black leading-none text-primary">
                  {job.arrived ? "On site" : formatCountdown(countdown)}
                </p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-foreground/45">
                  {job.distanceMiles !== null ? `${job.distanceMiles.toFixed(1)} mi away` : "No distance yet"}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-[9px] font-black uppercase tracking-widest text-foreground/45">
                  Reporting to customer
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-xs font-black uppercase tracking-widest">
                  <Radio className={`h-3.5 w-3.5 ${job.fix && !job.fix.stale ? "text-emerald-400" : "text-foreground/40"}`} />
                  {job.fix && !job.fix.stale ? "Live GPS" : "No fix yet"}
                </p>
                <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                  {job.route?.source === "mapbox" ? "Road route" : "Straight-line fallback"}
                </p>
              </div>
            </div>

            <TechJobMap
              bookingId={bookingId}
              destination={job.destination}
              fix={job.fix}
              routeGeometry={job.route?.geometry ?? null}
              arrived={job.arrived}
            />

            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <p className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-foreground/45">
                <MapPin className="h-3 w-3 text-primary" /> Drive to
              </p>
              <p className="mt-1 text-sm font-black uppercase tracking-tight">
                {job.destination.label || "No service address on this job"}
              </p>
              <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                {[job.service, job.appointment.window].filter(Boolean).join(" · ") || "Installation"}
              </p>
              {job.vehicle && (
                <p className="mt-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-foreground/40">
                  <Car className="h-3 w-3" /> {job.vehicle}
                </p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <a
                  href={navigateUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-primary"
                >
                  <Navigation className="h-3.5 w-3.5" /> Navigate
                </a>
                {job.customer.phone ? (
                  <a
                    href={`tel:${job.customer.phone.replace(/[^+\d]/g, "")}`}
                    className="flex items-center justify-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-foreground/70"
                  >
                    <Phone className="h-3.5 w-3.5" /> Call customer
                  </a>
                ) : (
                  <span className="flex items-center justify-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-foreground/30">
                    <MessageSquare className="h-3.5 w-3.5" /> No number
                  </span>
                )}
              </div>
            </div>

            {job.completed ? (
              <div className="flex items-center gap-2 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-xs font-black uppercase tracking-widest text-emerald-300">
                <CheckCircle2 className="h-4 w-4" /> Job complete
              </div>
            ) : (
              <Button
                onClick={() => void handleAdvance()}
                disabled={busy}
                className="h-12 w-full rounded-xl text-xs font-black uppercase tracking-widest"
              >
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {ACTION_LABEL[phase] || "Advance job"}
              </Button>
            )}
          </>
        )}
      </div>

      <Dialog open={showComplete} onOpenChange={setShowComplete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete installation</DialogTitle>
            <DialogDescription>
              Confirm the vehicle details to close this job out.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <Label htmlFor="vyear">Year</Label>
              <Input id="vyear" value={vehicleYear} onChange={(e) => setVehicleYear(e.target.value)} placeholder="2020" />
            </div>
            <div>
              <Label htmlFor="vmake">Make</Label>
              <Input id="vmake" value={vehicleMake} onChange={(e) => setVehicleMake(e.target.value)} placeholder="Toyota" />
            </div>
            <div>
              <Label htmlFor="vmodel">Model</Label>
              <Input id="vmodel" value={vehicleModel} onChange={(e) => setVehicleModel(e.target.value)} placeholder="Tacoma" />
            </div>
          </div>
          <div>
            <Label htmlFor="vtype">Install type</Label>
            <Input id="vtype" value={installType} onChange={(e) => setInstallType(e.target.value)} placeholder="Remote start" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowComplete(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleComplete()} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Mark complete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
