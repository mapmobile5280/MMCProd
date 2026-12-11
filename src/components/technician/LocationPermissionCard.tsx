"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, MapPin, ShieldAlert, Smartphone } from "lucide-react";
import { permissionHelp, type GeoPermission, type GeoPlatform } from "@/lib/geo-permission";

/**
 * The one place a technician is told whether their phone is sharing location.
 *
 * The customer's map has no other source: if the device is not sending a fix,
 * the car does not move, and nothing else on the screen says why. So the state
 * is stated plainly, the fix is one tap away, and the exact settings path is
 * written for the device in hand — iPhone, Android or a laptop.
 */
export function LocationPermissionCard({
  state,
  platform,
  request,
  distanceMiles,
  arrivalRadiusMiles,
  onGranted,
}: {
  state: GeoPermission;
  platform: GeoPlatform;
  request: () => Promise<GeoPermission>;
  distanceMiles: number | null;
  arrivalRadiusMiles: number;
  onGranted?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const help = permissionHelp(platform);

  const ask = async () => {
    setBusy(true);
    try {
      const next = await request();
      if (next === "granted") onGranted?.();
    } finally {
      setBusy(false);
    }
  };

  const distanceLine =
    distanceMiles !== null
      ? `${distanceMiles.toFixed(2)} miles from the customer. Arrival unlocks inside ${arrivalRadiusMiles} miles.`
      : "The customer sees your position once the device shares it.";

  if (state === "granted") {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
        <div className="flex-1">
          <p className="text-[9px] font-black uppercase tracking-widest text-emerald-400">
            Location sharing on
          </p>
          <p className="text-[11px] font-bold text-white/60">{distanceLine}</p>
          <p className="text-[9px] font-black uppercase tracking-widest text-white/30">
            Keep this tab open while you drive
          </p>
        </div>
      </div>
    );
  }

  if (state === "checking") {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        <p className="text-[10px] font-black uppercase tracking-widest text-white/45">
          Checking location permission
        </p>
      </div>
    );
  }

  if (state === "unsupported") {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-white/40" />
        <div>
          <p className="text-[9px] font-black uppercase tracking-widest text-white/50">
            This device cannot share location
          </p>
          <p className="text-[11px] font-bold text-white/50">
            The browser has no location support. Use a phone, or press “I&apos;ve Arrived” when you
            reach the customer.
          </p>
        </div>
      </div>
    );
  }

  if (state === "insecure") {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-red-500/25 bg-red-500/5 p-4">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
        <div>
          <p className="text-[9px] font-black uppercase tracking-widest text-red-300">
            Location needs a secure page
          </p>
          <p className="text-[11px] font-bold text-white/60">
            This page is not served over HTTPS, so the browser will not share location. Open the
            site at its https:// address, then allow location.
          </p>
        </div>
      </div>
    );
  }

  const denied = state === "denied";

  return (
    <div
      className={`rounded-2xl border p-4 ${
        denied ? "border-red-500/25 bg-red-500/5" : "border-amber-500/25 bg-amber-500/5"
      }`}
    >
      <div className="flex items-start gap-3">
        {denied ? (
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
        ) : (
          <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        )}
        <div className="flex-1">
          <p
            className={`text-[9px] font-black uppercase tracking-widest ${
              denied ? "text-red-300" : "text-amber-400"
            }`}
          >
            {denied ? "Location is blocked" : "Share your location"}
          </p>
          <p className="text-[11px] font-bold text-white/60">
            {denied
              ? "The customer cannot see you move until location is allowed for this site."
              : "The customer watches your drive on the map. Allow location so the car moves."}
          </p>

          <button
            type="button"
            onClick={ask}
            disabled={busy}
            className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-[10px] font-black uppercase tracking-widest text-primary-foreground disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
            {denied ? "Try again" : "Allow location"}
          </button>

          {denied ? (
            <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3">
              <p className="text-[9px] font-black uppercase tracking-widest text-white/50">
                {help.title}
              </p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[11px] text-white/55">
                {help.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ) : (
            <p className="mt-2 text-[9px] font-black uppercase tracking-widest text-white/30">
              {distanceLine}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
