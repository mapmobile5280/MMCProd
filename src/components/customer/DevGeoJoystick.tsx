"use client";

import { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Loader2 } from "lucide-react";

/**
 * DEV ONLY. Drives the technician's car from the customer's screen.
 *
 * Each arrow writes a new position through the same table the phone beacon
 * writes to, so the map, ETA and distance react exactly as they do in the field.
 * A press moves the car about 110 m; the number is a walking-size demo step, not
 * a claim about driving speed.
 *
 * The whole control only exists on a local development server with
 * NEXT_PUBLIC_DEV_GEO_JOYSTICK=1; deployed builds hide it and the endpoint
 * behind it answers 404.
 */
export const DEV_JOYSTICK_ENABLED =
  process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_DEV_GEO_JOYSTICK === "1";

const STEP_METERS = 110;

function bearingStep(bearing: number, meters: number) {
  const earthRadius = 6371000;
  const delta = meters / earthRadius;
  return { delta, bearing };
}

export function DevGeoJoystick({
  bookingId,
  latitude,
  longitude,
  onMoved,
}: {
  bookingId: string;
  latitude: number | null;
  longitude: number | null;
  /** Called after the new fix is stored, so the map and the numbers refresh. */
  onMoved?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);

  if (!DEV_JOYSTICK_ENABLED) return null;

  const move = async (bearing: number) => {
    if (latitude === null || longitude === null || busy) return;
    setBusy(true);
    try {
      // Flat-earth step over 110 m: the error is far smaller than GPS noise.
      const { delta } = bearingStep(bearing, STEP_METERS);
      const radians = (bearing * Math.PI) / 180;
      const dLat = (delta * Math.cos(radians) * 180) / Math.PI;
      const dLon =
        ((delta * Math.sin(radians)) /
          Math.max(0.15, Math.cos((latitude * Math.PI) / 180)) *
          180) /
        Math.PI;

      const res = await fetch("/api/dev/tech-location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId,
          latitude: latitude + dLat,
          longitude: longitude + dLon,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not move the car");
      setError(null);
      onMoved?.();
    } catch (err: any) {
      setError(err?.message || "Could not move the car");
    } finally {
      setBusy(false);
    }
  };

  if (!panelOpen) {
    return (
      <div className="absolute left-3 top-16 z-20">
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          aria-label="Open dev car controls"
          className="flex h-8 items-center gap-1 rounded-full border border-amber-300/30 bg-black/70 px-2.5 text-[8px] font-black uppercase tracking-widest text-amber-300/90 backdrop-blur-md"
        >
          Dev <ChevronDown className="h-3 w-3" />
        </button>
      </div>
    );
  }

  return (
    <div className="absolute bottom-[calc(7.5rem+env(safe-area-inset-bottom))] left-1/2 z-20 -translate-x-1/2">
      <div className="rounded-3xl border border-amber-300/30 bg-black/75 p-2 backdrop-blur-md">
        <button
          type="button"
          onClick={() => setPanelOpen(false)}
          aria-label="Close dev car controls"
          className="mb-1 flex w-full items-center justify-center gap-1 text-center text-[7px] font-black uppercase tracking-widest text-amber-300/80"
        >
          Dev · drive the car <ChevronUp className="h-3 w-3" />
        </button>
        <div className="grid grid-cols-3 grid-rows-3 gap-1">
          <span />
          <JoyButton label="Drive north" onClick={() => move(0)} busy={busy}>
            <ChevronUp className="h-4 w-4" />
          </JoyButton>
          <span />
          <JoyButton label="Drive west" onClick={() => move(270)} busy={busy}>
            <ChevronLeft className="h-4 w-4" />
          </JoyButton>
          <span className="flex h-9 w-9 items-center justify-center">
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-300" />
            ) : (
              <span className="h-2 w-2 rounded-full bg-amber-300/70" />
            )}
          </span>
          <JoyButton label="Drive east" onClick={() => move(90)} busy={busy}>
            <ChevronRight className="h-4 w-4" />
          </JoyButton>
          <span />
          <JoyButton label="Drive south" onClick={() => move(180)} busy={busy}>
            <ChevronDown className="h-4 w-4" />
          </JoyButton>
          <span />
        </div>
        {error ? (
          <p className="mt-1 max-w-[9rem] text-center text-[7px] font-bold uppercase text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function JoyButton({
  label,
  onClick,
  busy,
  children,
}: {
  label: string;
  onClick: () => void;
  busy: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={busy}
      className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-300/25 bg-amber-300/10 text-amber-200 active:scale-95 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
