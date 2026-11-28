"use client";

import { useEffect, useRef, useState } from "react";
import { Music, Volume1, Volume2, VolumeX, Headphones } from "lucide-react";
import { useSound } from "@/lib/sound/SoundProvider";

/**
 * Sound control: the only place a visitor turns audio on or off. Sits in the
 * navbar next to the theme toggle, so it is available on every page and every
 * screen size, and its state survives reloads.
 */
export function SoundControl() {
  const { music, sfx, volume, setMusic, setSfx, setVolume, play } = useSound();
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const silent = !music && !sfx;
  const Icon = silent ? VolumeX : volume < 0.4 ? Volume1 : Volume2;

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={silent ? "Sound is off — open sound settings" : "Sound settings"}
        title={silent ? "Sound: off" : "Sound: on"}
        className="flex h-10 w-10 items-center justify-center rounded-2xl border border-foreground/10 bg-foreground/5 text-foreground/70 transition-colors hover:bg-foreground/10 hover:text-primary"
      >
        <Icon className="h-4 w-4" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Sound settings"
          className="absolute right-0 top-12 z-[60] w-64 rounded-2xl border border-foreground/10 bg-background/95 p-4 shadow-2xl backdrop-blur-xl"
        >
          <p className="text-[10px] font-black uppercase tracking-widest text-foreground/40">
            Sound
          </p>

          <div className="mt-3 space-y-1">
            <Row
              icon={<Music className="h-4 w-4" />}
              label="Background music"
              checked={music}
              onChange={(next) => {
                setMusic(next);
                if (next) play("success");
              }}
            />
            <Row
              icon={<Headphones className="h-4 w-4" />}
              label="Interface sounds"
              checked={sfx}
              onChange={(next) => {
                setSfx(next);
                if (next) play("toggle");
              }}
            />
          </div>

          <label className="mt-4 block">
            <span className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-foreground/40">
              Volume
              <span className="text-foreground/60">{Math.round(volume * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(volume * 100)}
              onChange={(event) => setVolume(Number(event.target.value) / 100)}
              onPointerUp={() => play("tap")}
              className="mt-2 h-1 w-full cursor-pointer appearance-none rounded-full bg-foreground/15 accent-[#49c5d0]"
              aria-label="Volume"
            />
          </label>

          <p className="mt-4 text-[10px] leading-relaxed text-foreground/40">
            Music starts after your first click, as browsers require, and pauses whenever this tab is
            in the background.
          </p>
        </div>
      )}
    </div>
  );
}

function Row({
  icon,
  label,
  checked,
  onChange,
}: {
  icon: React.ReactNode;
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between rounded-xl px-1 py-2 text-left transition-colors hover:bg-foreground/5"
    >
      <span className="flex items-center gap-2 text-xs font-bold text-foreground/80">
        <span className={checked ? "text-primary" : "text-foreground/30"}>{icon}</span>
        {label}
      </span>
      <span
        className={`relative h-5 w-9 rounded-full transition-colors ${
          checked ? "bg-primary" : "bg-foreground/20"
        }`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
            checked ? "left-[1.15rem]" : "left-0.5"
          }`}
        />
      </span>
    </button>
  );
}
