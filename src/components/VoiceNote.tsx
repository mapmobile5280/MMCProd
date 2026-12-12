"use client";

import { useRef, useState } from "react";
import { AlertCircle, Loader2, Pause, Play } from "lucide-react";
import { parseVoiceBody } from "@/lib/voice-notes";
import { supabase } from "@/lib/supabase";

/** A fetch that carries the signed-in customer's token, or the staff one. */
export type AuthorizedFetch = (input: string, init?: RequestInit) => Promise<Response>;

export const customerFetch: AuthorizedFetch = async (input, init = {}) => {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return fetch(input, {
    ...init,
    headers: {
      ...(init.headers || {}),
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
  });
};

/**
 * One walkie-talkie clip inside a chat bubble.
 *
 * The bucket is private, so the audio comes from a short signed link that the
 * voice route hands out after it checks who is asking. The link is fetched on
 * the first press, not when the thread renders: a chat with ten clips must not
 * sign ten links before the customer reads anything.
 */
export function VoiceNote({
  bookingId,
  body,
  authorized = customerFetch,
  mine = false,
}: {
  bookingId: string;
  body: string;
  authorized?: AuthorizedFetch;
  mine?: boolean;
}) {
  const clip = useRef<HTMLAudioElement | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const note = parseVoiceBody(body);
  if (!note) return null;

  const label = note.seconds > 0 ? `${note.seconds}s voice note` : "Voice note";

  const toggle = async () => {
    if (state === "loading") return;
    if (state === "playing") {
      clip.current?.pause();
      setState("idle");
      return;
    }
    try {
      if (!src) {
        setState("loading");
        const res = await authorized(
          `/api/bookings/${bookingId}/voice?path=${encodeURIComponent(note.path)}`,
          { cache: "no-store" }
        );
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload.url) throw new Error(payload.error || "Clip unavailable");
        setSrc(payload.url as string);
        setState("idle");
        const audio = new Audio(payload.url as string);
        clip.current = audio;
        audio.onended = () => setState("idle");
        audio.onerror = () => setState("error");
        await audio.play();
        setState("playing");
        return;
      }
      const audio = clip.current ?? new Audio(src);
      clip.current = audio;
      audio.onended = () => setState("idle");
      audio.onerror = () => setState("error");
      await audio.play();
      setState("playing");
    } catch {
      setState("error");
    }
  };

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      aria-label={`Play ${label}`}
      className={`mt-1 flex items-center gap-2 rounded-full px-3 py-2 text-left transition-colors ${
        mine ? "bg-black/20 hover:bg-black/30" : "bg-white/10 hover:bg-white/15"
      }`}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15">
        {state === "loading" ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : state === "error" ? (
          <AlertCircle className="h-3.5 w-3.5 text-amber-300" />
        ) : state === "playing" ? (
          <Pause className="h-3.5 w-3.5" />
        ) : (
          <Play className="h-3.5 w-3.5" />
        )}
      </span>
      <span className="flex items-center gap-[3px]">
        {[10, 16, 7, 13, 18, 9, 14, 6, 12].map((height, index) => (
          <span
            key={index}
            className="w-[2px] rounded-full bg-current opacity-60"
            style={{ height }}
          />
        ))}
      </span>
      <span className="text-[10px] font-black uppercase tracking-widest opacity-80">
        {state === "error" ? "Try again" : note.seconds > 0 ? `0:${String(note.seconds).padStart(2, "0")}` : "Clip"}
      </span>
    </button>
  );
}
