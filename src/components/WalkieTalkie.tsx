"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Mic, Volume2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { customerFetch, type AuthorizedFetch } from "@/components/VoiceNote";
import {
  RADIO_CHUNK_SAMPLES,
  RADIO_SAMPLE_RATE,
  decodePcm16,
  encodePcm16,
  isRadioPayload,
  makeResampler,
  type RadioRole,
} from "@/lib/live-radio";

type RadioInfo = { channel: string; role: RadioRole };
type Status = "loading" | "ready" | "unavailable";

/**
 * Live push-to-talk radio.
 *
 * Hold the button and the microphone streams straight to the other end of the
 * job over a Supabase Realtime channel; let go and the sound stops. Nothing is
 * recorded, uploaded or saved: if the other person is not on the radio at that
 * moment, they miss it — like a real walkie-talkie. The button shows whether
 * the other end is listening and when they are talking back.
 */
export function WalkieTalkie({
  bookingId,
  authorized = customerFetch,
  disabled = false,
  disabledReason,
  className = "",
}: {
  bookingId: string;
  authorized?: AuthorizedFetch;
  /** Kept for callers of the old voice-note version; live radio sends nothing to chat. */
  onSent?: (message: unknown) => void;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
}) {
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [otherOnline, setOtherOnline] = useState(false);
  const [otherTalking, setOtherTalking] = useState(false);
  const [talking, setTalking] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  const infoRef = useRef<RadioInfo | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const otherOnlineRef = useRef(false);
  const talkingRef = useRef(false);
  const pressedRef = useRef(false);
  const seqRef = useRef(0);
  const lastSeqRef = useRef<Record<string, number>>({});
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playResamplerRef = useRef<ReturnType<typeof makeResampler> | null>(null);
  const playTimeRef = useRef(0);
  const otherTimerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const procRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const sinkRef = useRef<GainNode | null>(null);

  const flash = useCallback((text: string) => {
    setHint(text);
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => setHint(null), 4000);
  }, []);

  const ensureContext = useCallback(async () => {
    if (typeof window === "undefined") return null;
    if (!audioCtxRef.current) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor();
      audioCtxRef.current = ctx;
      playResamplerRef.current = makeResampler(RADIO_SAMPLE_RATE, ctx.sampleRate);
      playTimeRef.current = 0;
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        /* needs a user gesture; the unlock effect retries */
      }
    }
    return ctx;
  }, []);

  const stopTalking = useCallback(() => {
    pressedRef.current = false;
    if (procRef.current) {
      procRef.current.onaudioprocess = null;
      try {
        procRef.current.disconnect();
      } catch {
        /* already gone */
      }
      procRef.current = null;
    }
    try {
      sourceRef.current?.disconnect();
    } catch {
      /* already gone */
    }
    sourceRef.current = null;
    try {
      sinkRef.current?.disconnect();
    } catch {
      /* already gone */
    }
    sinkRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    talkingRef.current = false;
    setTalking(false);
  }, []);

  const handleAudio = useCallback(
    (raw: unknown) => {
      if (!isRadioPayload(raw)) return;
      const me = infoRef.current;
      if (!me || raw.from === me.role) return;

      const last = lastSeqRef.current[raw.from] ?? -1;
      if (raw.seq <= last) return;
      lastSeqRef.current[raw.from] = raw.seq;

      setOtherTalking(true);
      if (otherTimerRef.current) window.clearTimeout(otherTimerRef.current);
      otherTimerRef.current = window.setTimeout(() => setOtherTalking(false), 700);

      void (async () => {
        try {
          const ctx = await ensureContext();
          if (!ctx) return;
          if (ctx.state !== "running") {
            setNeedsTap(true);
            return;
          }
          const pcm = decodePcm16(raw.pcm);
          if (!pcm.length) return;
          const resampled = playResamplerRef.current
            ? playResamplerRef.current(pcm)
            : makeResampler(RADIO_SAMPLE_RATE, ctx.sampleRate)(pcm);
          if (!resampled.length) return;

          const buffer = ctx.createBuffer(1, resampled.length, ctx.sampleRate);
          buffer.getChannelData(0).set(resampled);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);

          const now = ctx.currentTime;
          let start = Math.max(now + 0.12, playTimeRef.current);
          // Fell behind (network gap) or queued far ahead: restart the small jitter buffer.
          if (playTimeRef.current < now - 0.02 || start > now + 0.7) start = now + 0.12;
          source.start(start);
          playTimeRef.current = start + buffer.duration;
        } catch {
          /* a broken frame is skipped; live audio does not retry */
        }
      })();
    },
    [ensureContext]
  );

  // Join the job's radio channel while this button is on screen.
  useEffect(() => {
    if (disabled) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    setStatus("loading");
    setError(null);

    void (async () => {
      try {
        const res = await authorized(`/api/bookings/${bookingId}/radio`, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !body.channel || !body.role) {
          setStatus("unavailable");
          setError(body.error || "The radio is not available for this job.");
          return;
        }
        const info: RadioInfo = { channel: body.channel, role: body.role };
        infoRef.current = info;
        lastSeqRef.current = {};
        channel = supabase.channel(info.channel, {
          config: {
            broadcast: { self: false },
            presence: {
              key: `${info.role}-${Math.random().toString(36).slice(2, 10)}`,
            },
          },
        });
        channelRef.current = channel;

        channel
          .on("broadcast", { event: "audio" }, (message) => handleAudio(message?.payload))
          .on("presence", { event: "sync" }, () => {
            const state = channel?.presenceState() as
              | Record<string, Array<Record<string, unknown>>>
              | undefined;
            let found = false;
            Object.values(state || {}).forEach((list) => {
              list.forEach((entry) => {
                if (entry && entry.role && entry.role !== info.role) found = true;
              });
            });
            otherOnlineRef.current = found;
            setOtherOnline(found);
          })
          .subscribe((subscription) => {
            if (subscription === "SUBSCRIBED") {
              setStatus("ready");
              void channel?.track({ role: info.role, at: Date.now() });
            }
          });
      } catch {
        if (!cancelled) {
          setStatus("unavailable");
          setError("The radio is not available right now.");
        }
      }
    })();

    return () => {
      cancelled = true;
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      infoRef.current = null;
      otherOnlineRef.current = false;
      setOtherOnline(false);
      setOtherTalking(false);
      if (otherTimerRef.current) window.clearTimeout(otherTimerRef.current);
      stopTalking();
    };
  }, [authorized, bookingId, disabled, handleAudio, stopTalking]);

  // A stop if the screen is hidden or loses focus mid-sentence.
  useEffect(() => {
    if (!talking) return;
    const stop = () => stopTalking();
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [talking, stopTalking]);

  // Browsers keep sound locked until a gesture; any tap unlocks the radio.
  useEffect(() => {
    if (!needsTap) return;
    const unlock = () => {
      void ensureContext().then((ctx) => {
        if (ctx && ctx.state === "running") setNeedsTap(false);
      });
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [needsTap, ensureContext]);

  useEffect(
    () => () => {
      if (otherTimerRef.current) window.clearTimeout(otherTimerRef.current);
      if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx) void ctx.close().catch(() => undefined);
    },
    []
  );

  useEffect(() => {
    if (disabled) stopTalking();
  }, [disabled, stopTalking]);

  const startTalking = useCallback(async () => {
    if (disabled) return;
    const me = infoRef.current;
    if (!me || status !== "ready" || talkingRef.current) return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      flash("This browser cannot use the microphone.");
      return;
    }
    if (!otherOnlineRef.current) {
      flash("Nobody is on the radio right now. It is live only, so they would miss it.");
      return;
    }
    pressedRef.current = true;
    talkingRef.current = true;
    try {
      const ctx = await ensureContext();
      if (!ctx) {
        pressedRef.current = false;
        talkingRef.current = false;
        flash("This browser cannot play or record sound.");
        return;
      }
      if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!pressedRef.current) {
        mic.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = mic;

      const source = ctx.createMediaStreamSource(mic);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const sink = ctx.createGain();
      sink.gain.value = 0;

      const resampler = makeResampler(ctx.sampleRate, RADIO_SAMPLE_RATE);
      let pending = new Float32Array(0);
      seqRef.current = 0;

      processor.onaudioprocess = (event) => {
        if (!pressedRef.current) return;
        const input = event.inputBuffer.getChannelData(0).slice();
        const down = resampler(input);
        if (!down.length) return;
        const merged = new Float32Array(pending.length + down.length);
        merged.set(pending, 0);
        merged.set(down, pending.length);
        let offset = 0;
        while (merged.length - offset >= RADIO_CHUNK_SAMPLES) {
          const chunk = merged.slice(offset, offset + RADIO_CHUNK_SAMPLES);
          offset += RADIO_CHUNK_SAMPLES;
          const channel = channelRef.current;
          if (channel && pressedRef.current) {
            void channel.send({
              type: "broadcast",
              event: "audio",
              payload: {
                from: me.role,
                seq: seqRef.current++,
                pcm: encodePcm16(chunk),
              },
            });
          }
        }
        pending = merged.slice(offset);
      };

      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);

      sourceRef.current = source;
      procRef.current = processor;
      sinkRef.current = sink;
      setTalking(true);
    } catch {
      pressedRef.current = false;
      talkingRef.current = false;
      setTalking(false);
      stopTalking();
      flash("Allow the microphone to use the radio.");
    }
  }, [disabled, ensureContext, flash, status, stopTalking]);

  const live = status === "ready" && otherOnline;
  const title = disabled
    ? disabledReason || "Walkie-talkie unavailable"
    : status === "unavailable"
      ? error || "Walkie-talkie unavailable"
      : talking
        ? "Release to stop talking"
        : !otherOnline
          ? "Live radio. Nobody is listening right now; hold when they are online."
          : otherTalking
            ? "They are talking"
            : "Hold to talk live. Nothing is recorded.";

  const label = talking
    ? "Release to stop"
    : status === "unavailable"
      ? error || "Radio unavailable"
      : !otherOnline
        ? "Live radio · nobody listening"
        : otherTalking
          ? "They are talking"
          : "Hold to talk · live only";

  return (
    <span className={`relative inline-flex flex-col items-center ${className}`}>
      <button
        type="button"
        disabled={disabled || status === "unavailable"}
        aria-label={title}
        title={title}
        aria-pressed={talking}
        onPointerDown={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
          void startTalking();
        }}
        onPointerUp={(event) => {
          event.preventDefault();
          stopTalking();
        }}
        onPointerCancel={stopTalking}
        onLostPointerCapture={stopTalking}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if ((event.key === " " || event.key === "Enter") && !event.repeat) {
            event.preventDefault();
            void startTalking();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === " " || event.key === "Enter") {
            event.preventDefault();
            stopTalking();
          }
        }}
        className={`relative flex h-11 w-11 touch-none select-none items-center justify-center rounded-full border transition-all disabled:opacity-40 ${
          talking
            ? "border-transparent bg-rose-500 text-white shadow-[0_0_0_8px_rgba(244,63,94,0.18)]"
            : otherTalking
              ? "border-primary/70 bg-primary/20 text-primary shadow-[0_0_0_6px_rgba(80,206,235,0.14)]"
              : !live
                ? "border-white/10 bg-black/40 text-white/40"
                : "border-white/15 bg-black/60 text-white/75 backdrop-blur-md hover:border-primary/50 hover:text-primary"
        }`}
      >
        {talking && (
          <span className="absolute inset-0 animate-ping rounded-full border-2 border-rose-400/60" />
        )}
        {talking ? (
          <Mic className="h-4 w-4" />
        ) : otherTalking ? (
          <Volume2 className="h-4 w-4" />
        ) : (
          <Mic className="h-4 w-4" />
        )}
        <span
          className={`absolute bottom-0.5 right-0.5 h-2 w-2 rounded-full border border-black/60 ${
            live ? "bg-emerald-400" : "bg-white/25"
          }`}
          aria-hidden="true"
        />
      </button>
      {hint ? (
        <span className="pointer-events-none absolute -bottom-9 left-1/2 z-20 w-max max-w-[13rem] -translate-x-1/2 rounded-md bg-black/90 px-2 py-1 text-center text-[8px] font-black uppercase tracking-widest text-white/85 shadow-lg">
          {hint}
        </span>
      ) : needsTap ? (
        <span className="pointer-events-none absolute -bottom-9 left-1/2 z-20 w-max max-w-[12rem] -translate-x-1/2 rounded-md bg-black/85 px-2 py-1 text-center text-[8px] font-black uppercase tracking-widest text-amber-300">
          Tap the screen to hear the radio
        </span>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {label}
      </span>
    </span>
  );
}
