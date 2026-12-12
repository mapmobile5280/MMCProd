"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { MAX_VOICE_SECONDS } from "@/lib/voice-notes";
import { customerFetch, type AuthorizedFetch } from "@/components/VoiceNote";

type State = "idle" | "recording" | "sending" | "sent" | "error";

/**
 * Push-to-talk.
 *
 * Hold the button to record, let go to send. The clip goes to the job's chat as
 * a voice note, so the technician hears it on the road instead of reading a
 * text at the wheel. Recording stops itself at the length limit, which keeps a
 * stuck finger from uploading a five-minute file.
 */
export function WalkieTalkie({
  bookingId,
  authorized = customerFetch,
  onSent,
  disabled = false,
  disabledReason,
  className = "",
}: {
  bookingId: string;
  authorized?: AuthorizedFetch;
  onSent?: (message: unknown) => void;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
}) {
  const [state, setState] = useState<State>("idle");
  const [seconds, setSeconds] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stream = useRef<MediaStream | null>(null);
  const startedAt = useRef(0);
  const ticker = useRef<number | null>(null);
  const stopTimer = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (ticker.current) window.clearInterval(ticker.current);
    if (stopTimer.current) window.clearTimeout(stopTimer.current);
    ticker.current = null;
    stopTimer.current = null;
  }, []);

  const release = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);

  useEffect(() => () => {
    clearTimers();
    try {
      recorder.current?.state === "recording" && recorder.current.stop();
    } catch {
      /* already stopped */
    }
    release();
  }, [clearTimers, release]);

  const send = useCallback(
    async (blob: Blob, mimeType: string, durationSeconds: number) => {
      setState("sending");
      setMessage(null);
      try {
        const res = await authorized(`/api/bookings/${bookingId}/voice`, {
          method: "POST",
          headers: {
            "Content-Type": mimeType || "audio/webm",
            "x-duration-seconds": String(Math.max(1, Math.round(durationSeconds))),
          },
          body: blob,
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(payload?.error || "Could not send the voice note");
        setState("sent");
        setMessage("Voice note sent");
        onSent?.(payload?.message);
        window.setTimeout(() => {
          setState("idle");
          setMessage(null);
        }, 2600);
      } catch (error) {
        setState("error");
        setMessage(error instanceof Error ? error.message : "Could not send the voice note");
        window.setTimeout(() => {
          setState("idle");
          setMessage(null);
        }, 4000);
      }
    },
    [authorized, bookingId, onSent]
  );

  const start = useCallback(async () => {
    if (disabled || state === "recording" || state === "sending") return;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setState("error");
      setMessage("This browser cannot record sound.");
      return;
    }
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = mic;
      chunks.current = [];
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) =>
        typeof MediaRecorder !== "undefined" ? MediaRecorder.isTypeSupported(type) : false
      );
      const rec = new MediaRecorder(mic, mime ? { mimeType: mime } : undefined);
      recorder.current = rec;
      rec.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.current.push(event.data);
      };
      rec.onstop = () => {
        clearTimers();
        const duration = Math.min(MAX_VOICE_SECONDS, (Date.now() - startedAt.current) / 1000);
        const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
        chunks.current = [];
        release();
        if (blob.size < 800 || duration < 0.6) {
          setState("idle");
          setMessage("Hold the button while you talk");
          window.setTimeout(() => setMessage(null), 2500);
          return;
        }
        void send(blob, rec.mimeType || "audio/webm", duration);
      };
      startedAt.current = Date.now();
      setSeconds(0);
      setMessage(null);
      rec.start();
      setState("recording");
      ticker.current = window.setInterval(() => {
        setSeconds(Math.min(MAX_VOICE_SECONDS, Math.floor((Date.now() - startedAt.current) / 1000)));
      }, 250);
      stopTimer.current = window.setTimeout(() => {
        if (rec.state === "recording") rec.stop();
      }, MAX_VOICE_SECONDS * 1000);
    } catch {
      release();
      setState("error");
      setMessage("Allow the microphone to use the walkie-talkie.");
      window.setTimeout(() => {
        setState("idle");
        setMessage(null);
      }, 4000);
    }
  }, [clearTimers, disabled, release, send, state]);

  const stop = useCallback(() => {
    const rec = recorder.current;
    if (rec && rec.state === "recording") rec.stop();
  }, []);

  const recording = state === "recording";
  const busy = state === "sending";
  const title = disabled
    ? disabledReason || "Walkie-talkie unavailable"
    : recording
      ? "Release to send"
      : busy
        ? "Sending voice note"
        : "Hold to talk";

  return (
    <span className={`relative inline-flex flex-col items-center ${className}`}>
      <button
        type="button"
        disabled={disabled || busy}
        aria-label={title}
        title={title}
        onPointerDown={(event) => {
          event.preventDefault();
          (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
          void start();
        }}
        onPointerUp={(event) => {
          event.preventDefault();
          stop();
        }}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onKeyDown={(event) => {
          if (event.key === " " || event.key === "Enter") {
            event.preventDefault();
            void start();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === " " || event.key === "Enter") stop();
        }}
        className={`relative flex h-11 w-11 touch-none select-none items-center justify-center rounded-full border transition-all disabled:opacity-40 ${
          recording
            ? "border-transparent bg-rose-500 text-white shadow-[0_0_0_8px_rgba(244,63,94,0.18)]"
            : "border-white/15 bg-black/60 text-white/75 backdrop-blur-md hover:border-primary/50 hover:text-primary"
        }`}
      >
        {recording && (
          <span className="absolute inset-0 animate-ping rounded-full border-2 border-rose-400/60" />
        )}
        {busy ? (
          <Square className="h-3.5 w-3.5" />
        ) : recording ? (
          <span className="text-[10px] font-black tabular-nums">{seconds}s</span>
        ) : (
          <Mic className="h-4 w-4" />
        )}
      </button>
      {message ? (
        <span className="pointer-events-none absolute -bottom-7 left-1/2 z-10 w-max max-w-[10rem] -translate-x-1/2 rounded-md bg-black/85 px-2 py-1 text-center text-[8px] font-black uppercase tracking-widest text-white/80">
          {message}
        </span>
      ) : null}
    </span>
  );
}
