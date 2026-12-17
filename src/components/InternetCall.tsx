"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Loader2, PhoneCall, PhoneIncoming, PhoneOff } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { customerFetch, type AuthorizedFetch } from "@/components/VoiceNote";
import type { RadioRole } from "@/lib/live-radio";
import {
  CALL_MAX_SECONDS,
  CALL_RING_INTERVAL_MS,
  CALL_RING_TIMEOUT_MS,
  CallAudioEngine,
  callEvent,
  callTopic,
  isCallAudioPayload,
  newCallId,
  type CallCaller,
} from "@/lib/internet-call";

/**
 * In-app internet call for a live job.
 *
 * The call button does not open the phone dialer and needs no phone number:
 * the customer and the technician talk browser-to-browser over the internet.
 * The internet call is live only, like the radio: it is refused once the
 * technician has arrived or the job is closed.
 */
type CallPhase = "preparing" | "incoming" | "ringing" | "connecting" | "active" | "ended" | "error";

type CallView = {
  id: string;
  phase: CallPhase;
  message?: string | null;
  connectedAt?: number | null;
  caller?: CallCaller;
};

function formatDuration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.max(0, seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Ticks while a call is connected so the duration stays live. */
function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

function micErrorMessage(error: unknown, action: "start" | "answer") {
  const name = (error as { name?: string })?.name || "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return action === "answer"
      ? "Allow the microphone to answer the internet call."
      : "Allow the microphone to start the internet call.";
  }
  if (name === "NotFoundError") return "No microphone was found on this device.";
  if (error instanceof Error && error.message) return error.message;
  return action === "answer"
    ? "The internet call could not connect on this device."
    : "The internet call is not available right now.";
}

function CallBackdrop({ children, label }: { children: React.ReactNode; label: string }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/70 px-4 text-white backdrop-blur-sm"
    >
      <div className="w-full max-w-sm rounded-[2rem] border border-white/10 bg-[#0a141a] p-6 text-center shadow-2xl">
        {children}
      </div>
    </div>,
    document.body
  );
}

/* -------------------------------------------------------------------------- */
/* Caller: the customer taps Call                                            */
/* -------------------------------------------------------------------------- */

export function InternetCallButton({
  bookingId,
  callPath,
  authorized = customerFetch,
  peerLabel = "your technician",
  label = "Internet call",
  ariaLabel,
  iconOnly = false,
  disabled = false,
  className = "",
}: {
  bookingId: string;
  callPath?: string;
  authorized?: AuthorizedFetch;
  peerLabel?: string;
  label?: string;
  ariaLabel?: string;
  iconOnly?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<CallView | null>(null);
  const viewRef = useRef<CallView | null>(null);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const infoRef = useRef<{ channel: string; role: RadioRole; caller: CallCaller } | null>(null);
  const engineRef = useRef<CallAudioEngine | null>(null);
  const ringIntervalRef = useRef<number | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const capTimeoutRef = useRef<number | null>(null);
  const missedPostedRef = useRef(false);
  const now = useNow(view?.phase === "active");

  const updateView = (next: CallView | null) => {
    viewRef.current = next;
    setView(next);
  };

  const clearTimers = () => {
    if (ringIntervalRef.current) {
      window.clearInterval(ringIntervalRef.current);
      ringIntervalRef.current = null;
    }
    if (ringTimeoutRef.current) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (capTimeoutRef.current) {
      window.clearTimeout(capTimeoutRef.current);
      capTimeoutRef.current = null;
    }
  };

  const dropEngine = () => {
    engineRef.current?.dispose();
    engineRef.current = null;
  };

  const sendEvent = (event: string, payload: unknown) => {
    const channel = channelRef.current;
    if (!channel) return;
    void channel.send({ type: "broadcast", event, payload }).catch(() => undefined);
  };

  /**
   * Leave a record in the job chat when a ring is not answered. The call is
   * live only, so the chat is the one place a missed call survives.
   */
  const postMissedCall = (keepalive = false) => {
    if (missedPostedRef.current) return;
    missedPostedRef.current = true;
    // The call route knows who started the call (customer, technician or office),
    // so the chat row is not mislabelled as the technician's own message.
    void authorized(callPath || `/api/bookings/${bookingId}/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outcome: "missed" }),
      keepalive,
    }).catch(() => undefined);
  };

  const teardown = () => {
    clearTimers();
    dropEngine();
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    infoRef.current = null;
    busyRef.current = false;
  };

  /** Leave the call screen. The caller must end a live call first. */
  const closeOverlay = () => {
    teardown();
    updateView(null);
    setOpen(false);
  };

  const hangUp = () => {
    const current = viewRef.current;
    const info = infoRef.current;
    if (current && ["ringing", "connecting", "active"].includes(current.phase)) {
      sendEvent("end", { callId: current.id, from: info?.role || "customer" });
    }
    if (current?.phase === "ringing") postMissedCall();
    closeOverlay();
  };

  const start = () => {
    if (disabled || busyRef.current) return;
    busyRef.current = true;
    missedPostedRef.current = false;
    setOpen(true);
    const callId = newCallId("customer");
    updateView({ id: callId, phase: "preparing" });

    const engine = new CallAudioEngine((payload) => sendEvent("audio", payload));
    engineRef.current = engine;
    // Arm inside the tap so mobile browsers unlock audio and ask for the mic.
    // The no-op catch stops a teardown during the permission prompt from
    // turning into an unhandled rejection; the await below still sees the error.
    const armed = engine.arm();
    armed.catch(() => undefined);

    void (async () => {
      try {
        const res = await authorized(callPath || `/api/bookings/${bookingId}/call`, {
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.channel) {
          throw new Error(body.error || "The internet call is not available for this job.");
        }
        await armed;
        if (!aliveRef.current || viewRef.current?.id !== callId) {
          engine.dispose();
          return;
        }
        const info: { channel: string; role: RadioRole; caller: CallCaller } = {
          channel: String(body.channel),
          role: body.role === "tech" ? "tech" : "customer",
          caller: body.caller === "office" ? "office" : "customer",
        };
        infoRef.current = info;

        const channel = supabase.channel(callTopic(info.channel), {
          config: {
            broadcast: { self: false },
            presence: { key: `${info.role}-${Math.random().toString(36).slice(2, 10)}` },
          },
        });
        channelRef.current = channel;

        const connect = () => {
          const current = viewRef.current;
          if (!current || current.id !== callId) return;
          if (current.phase !== "ringing" && current.phase !== "preparing") return;
          clearTimers();
          engine.go(callId, info.role);
          updateView({ id: callId, phase: "active", connectedAt: Date.now() });
          void channel.track({ role: info.role, state: "active", callId }).catch(() => undefined);
          capTimeoutRef.current = window.setTimeout(() => {
            const latest = viewRef.current;
            if (!latest || latest.id !== callId || latest.phase !== "active") return;
            sendEvent("end", { callId, from: info.role });
            clearTimers();
            dropEngine();
            updateView({
              id: callId,
              phase: "ended",
              message: "Call ended. The 10-minute limit was reached.",
            });
            busyRef.current = false;
          }, CALL_MAX_SECONDS * 1000);
        };

        channel
          .on("broadcast", { event: "accept" }, (message) => {
            const event = callEvent(message?.payload);
            if (event && event.callId === callId && event.from !== info.role) connect();
          })
          .on("broadcast", { event: "decline" }, (message) => {
            const event = callEvent(message?.payload);
            if (!event || event.callId !== callId) return;
            const current = viewRef.current;
            if (!current || current.phase === "ended" || current.phase === "error") return;
            clearTimers();
            dropEngine();
            updateView({
              id: callId,
              phase: "ended",
              message:
                event.reason === "busy"
                  ? `${peerLabel} is on another call.`
                  : `${peerLabel} declined the call.`,
            });
            busyRef.current = false;
          })
          .on("broadcast", { event: "end" }, (message) => {
            const event = callEvent(message?.payload);
            if (!event || event.callId !== callId) return;
            const current = viewRef.current;
            if (!current || current.phase === "ended" || current.phase === "error") return;
            clearTimers();
            dropEngine();
            updateView({ id: callId, phase: "ended", message: "Call ended." });
            busyRef.current = false;
          })
          .on("broadcast", { event: "audio" }, (message) => {
            const payload = message?.payload;
            if (!isCallAudioPayload(payload) || payload.callId !== callId) return;
            if (payload.from === info.role) return;
            const current = viewRef.current;
            if (!current) return;
            if (current.phase === "ringing") connect();
            if (viewRef.current?.phase === "active") void engine.receive(payload, info.role);
          })
          .on("presence", { event: "sync" }, () => {
            if (viewRef.current?.phase !== "ringing") return;
            const state = channel.presenceState() as Record<
              string,
              Array<Record<string, unknown>>
            >;
            for (const list of Object.values(state || {})) {
              for (const entry of list) {
                if (
                  entry?.role &&
                  entry.role !== info.role &&
                  entry.state === "active" &&
                  entry.callId === callId
                ) {
                  connect();
                  return;
                }
              }
            }
          });

        channel.subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          if (!aliveRef.current || viewRef.current?.id !== callId) return;
          updateView({ id: callId, phase: "ringing" });
          void channel.track({ role: info.role, state: "ringing", callId }).catch(() => undefined);
          const ring = () =>
            sendEvent("ring", { callId, from: info.role, caller: info.caller });
          ring();
          ringIntervalRef.current = window.setInterval(ring, CALL_RING_INTERVAL_MS);
          ringTimeoutRef.current = window.setTimeout(() => {
            const current = viewRef.current;
            if (!current || current.id !== callId || current.phase !== "ringing") return;
            clearTimers();
            dropEngine();
            sendEvent("end", { callId, from: info.role });
            postMissedCall();
            updateView({
              id: callId,
              phase: "ended",
              message: "No answer. The technician did not pick up.",
            });
            busyRef.current = false;
          }, CALL_RING_TIMEOUT_MS);
        });
      } catch (error) {
        engine.dispose();
        if (engineRef.current === engine) engineRef.current = null;
        if (!aliveRef.current) return;
        clearTimers();
        updateView({ id: callId, phase: "error", message: micErrorMessage(error, "start") });
        busyRef.current = false;
      }
    })();
  };

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      const current = viewRef.current;
      const info = infoRef.current;
      if (current && ["ringing", "connecting", "active"].includes(current.phase)) {
        const channel = channelRef.current;
        if (channel) {
          void channel
            .send({
              type: "broadcast",
              event: "end",
              payload: { callId: current.id, from: info?.role || "customer" },
            })
            .catch(() => undefined);
        }
      }
      if (current?.phase === "ringing") postMissedCall(true);
      clearTimers();
      dropEngine();
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      infoRef.current = null;
      viewRef.current = null;
      busyRef.current = false;
    };
    // Helpers only touch refs and the stable state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const duration = view?.connectedAt ? Math.max(0, Math.floor((now - view.connectedAt) / 1000)) : 0;
  const phase = view?.phase;
  const iconTone =
    phase === "active"
      ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-300"
      : phase === "ended" || phase === "error"
        ? phase === "error"
          ? "border-red-400/35 bg-red-400/10 text-red-300"
          : "border-white/15 bg-white/5 text-white/70"
        : "border-primary/40 bg-primary/15 text-primary";

  return (
    <>
      <button
        type="button"
        onClick={start}
        disabled={disabled}
        aria-label={ariaLabel || label}
        title={ariaLabel || label}
        className={className}
      >
        {iconOnly ? (
          <PhoneCall className="h-4 w-4" />
        ) : (
          <>
            <PhoneCall className="h-4 w-4" />
            <span>{label}</span>
          </>
        )}
      </button>

      {open && view ? (
        <CallBackdrop label="Internet call">
          <span
            className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full border ${iconTone} ${
              phase === "ringing" || phase === "preparing" ? "animate-pulse" : ""
            }`}
          >
            {phase === "preparing" || phase === "ringing" ? (
              <Loader2 className="h-7 w-7 animate-spin" />
            ) : phase === "active" ? (
              <PhoneCall className="h-7 w-7" />
            ) : phase === "error" ? (
              <PhoneOff className="h-7 w-7" />
            ) : (
              <PhoneOff className="h-7 w-7" />
            )}
          </span>
          <p className="mt-4 text-[9px] font-black uppercase tracking-widest text-white/40">
            Internet call
          </p>
          <h2 className="mt-1 text-xl font-black uppercase leading-tight tracking-tight">
            {phase === "preparing" || phase === "ringing"
              ? `Calling ${peerLabel}`
              : phase === "active"
                ? "Connected"
                : phase === "error"
                  ? "Call not available"
                  : "Call ended"}
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-white/60">
            {phase === "preparing"
              ? "Opening the internet audio link…"
              : phase === "ringing"
                ? "Ringing over the internet. Both of you need the app open."
                : phase === "active"
                  ? `${peerLabel} · ${formatDuration(duration)}`
                  : view.message || (phase === "error" ? "The internet call is not available." : "Call ended.")}
          </p>
          {phase === "active" && (
            <p className="mt-2 inline-flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-emerald-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              Live · nothing is recorded
            </p>
          )}
          <p className="mt-3 text-[9px] font-bold uppercase tracking-widest text-white/30">
            Internet call · 10-minute limit · uses your microphone and internet data
          </p>

          <div className="mt-5">
            {phase === "active" || phase === "ringing" || phase === "preparing" ? (
              <button
                type="button"
                onClick={hangUp}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-rose-500 text-[10px] font-black uppercase tracking-widest text-white transition-opacity hover:opacity-90"
              >
                <PhoneOff className="h-4 w-4" />
                {phase === "active" ? "End call" : "Cancel call"}
              </button>
            ) : (
              <button
                type="button"
                onClick={closeOverlay}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-white/15 text-[10px] font-black uppercase tracking-widest text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
              >
                Close
              </button>
            )}
          </div>
        </CallBackdrop>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Callee: the technician answers the incoming internet call                  */
/* -------------------------------------------------------------------------- */

export function IncomingCallHost({
  bookingId,
  callPath,
  authorized = customerFetch,
  peerLabel = "The customer",
  enabled = true,
}: {
  bookingId: string;
  callPath?: string;
  authorized?: AuthorizedFetch;
  peerLabel?: string;
  enabled?: boolean;
}) {
  const [view, setView] = useState<CallView | null>(null);
  const viewRef = useRef<CallView | null>(null);
  const aliveRef = useRef(true);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const infoRef = useRef<{ channel: string; role: RadioRole } | null>(null);
  const engineRef = useRef<CallAudioEngine | null>(null);
  const capTimeoutRef = useRef<number | null>(null);
  const now = useNow(view?.phase === "active");

  const updateView = (next: CallView | null) => {
    viewRef.current = next;
    setView(next);
  };

  const dropEngine = () => {
    engineRef.current?.dispose();
    engineRef.current = null;
  };

  const sendEvent = (event: string, payload: unknown) => {
    const channel = channelRef.current;
    if (!channel) return;
    void channel.send({ type: "broadcast", event, payload }).catch(() => undefined);
  };

  const clearCap = () => {
    if (capTimeoutRef.current) {
      window.clearTimeout(capTimeoutRef.current);
      capTimeoutRef.current = null;
    }
  };

  useEffect(() => {
    if (!enabled) return;
    aliveRef.current = true;
    let cancelled = false;

    const join = async () => {
      try {
        const res = await authorized(callPath || `/api/bookings/${bookingId}/call`, {
          cache: "no-store",
        });
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !body.channel || body.role !== "tech") return;
        const info: { channel: string; role: RadioRole } = {
          channel: String(body.channel),
          role: "tech",
        };
        infoRef.current = info;

        const channel = supabase.channel(callTopic(info.channel), {
          config: {
            broadcast: { self: false },
            presence: { key: `tech-${Math.random().toString(36).slice(2, 10)}` },
          },
        });
        channelRef.current = channel;

        channel
          .on("broadcast", { event: "ring" }, (message) => {
            const event = callEvent(message?.payload);
            if (!event || event.from !== "customer" || cancelled) return;
            const current = viewRef.current;
            if (current) {
              if (
                current.id === event.callId &&
                (current.phase === "active" || current.phase === "connecting")
              ) {
                // Re-send the answer in case the first accept was lost.
                sendEvent("accept", { callId: event.callId, from: info.role });
                if (current.phase === "active") {
                  void channel
                    .track({ role: info.role, state: "active", callId: event.callId })
                    .catch(() => undefined);
                }
              } else if (
                current.id !== event.callId &&
                (current.phase === "incoming" || current.phase === "active")
              ) {
                sendEvent("decline", { callId: event.callId, from: info.role, reason: "busy" });
              }
              return;
            }
            updateView({
              id: event.callId,
              phase: "incoming",
              caller: event.caller === "office" ? "office" : "customer",
            });
            try {
              navigator.vibrate?.([300, 200, 300]);
            } catch {
              /* vibration is optional */
            }
          })
          .on("broadcast", { event: "end" }, (message) => {
            const event = callEvent(message?.payload);
            if (!event || event.from !== "customer" || cancelled) return;
            const current = viewRef.current;
            if (!current || current.id !== event.callId) return;
            if (current.phase === "incoming") {
              // Caller hung up before an answer: the ring just stops.
              updateView(null);
              return;
            }
            if (current.phase === "ended" || current.phase === "error") return;
            clearCap();
            dropEngine();
            updateView({ id: current.id, phase: "ended", message: "Call ended." });
            void channel
              .track({ role: info.role, state: "idle", callId: null })
              .catch(() => undefined);
          })
          .on("broadcast", { event: "audio" }, (message) => {
            const payload = message?.payload;
            if (cancelled || !isCallAudioPayload(payload) || payload.from !== "customer") return;
            const current = viewRef.current;
            if (!current || current.id !== payload.callId || current.phase !== "active") return;
            const engine = engineRef.current;
            if (engine) void engine.receive(payload, info.role);
          });

        channel.subscribe((status) => {
          if (status === "SUBSCRIBED" && !cancelled) {
            void channel
              .track({ role: info.role, state: "idle", callId: null })
              .catch(() => undefined);
          }
        });
      } catch {
        /* no listener: the customer's call just rings out */
      }
    };

    void join();

    return () => {
      cancelled = true;
      aliveRef.current = false;
      const current = viewRef.current;
      const info = infoRef.current;
      if (current && (current.phase === "active" || current.phase === "connecting")) {
        const channel = channelRef.current;
        if (channel) {
          void channel
            .send({
              type: "broadcast",
              event: "end",
              payload: { callId: current.id, from: info?.role || "tech" },
            })
            .catch(() => undefined);
        }
      }
      clearCap();
      dropEngine();
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
      infoRef.current = null;
      viewRef.current = null;
      setView(null);
    };
    // Helpers only touch refs and the stable state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorized, bookingId, enabled, callPath]);

  const answer = () => {
    const current = viewRef.current;
    const info = infoRef.current;
    if (!current || current.phase !== "incoming" || !info) return;
    updateView({ id: current.id, phase: "connecting" });
    const engine = new CallAudioEngine((payload) => sendEvent("audio", payload));
    engineRef.current = engine;
    // Arm inside the tap so mobile browsers unlock audio and ask for the mic.
    const armed = engine.arm();
    void armed.then(
      () => {
        if (
          !aliveRef.current ||
          viewRef.current?.id !== current.id ||
          viewRef.current?.phase !== "connecting"
        ) {
          engine.dispose();
          return;
        }
        engine.go(current.id, info.role);
        sendEvent("accept", { callId: current.id, from: info.role });
        void channelRef.current
          ?.track({ role: info.role, state: "active", callId: current.id })
          .catch(() => undefined);
        updateView({ id: current.id, phase: "active", connectedAt: Date.now() });
        capTimeoutRef.current = window.setTimeout(() => {
          const latest = viewRef.current;
          if (!latest || latest.id !== current.id || latest.phase !== "active") return;
          sendEvent("end", { callId: current.id, from: info.role });
          clearCap();
          dropEngine();
          void channelRef.current
            ?.track({ role: info.role, state: "idle", callId: null })
            .catch(() => undefined);
          updateView({
            id: current.id,
            phase: "ended",
            message: "Call ended. The 10-minute limit was reached.",
          });
        }, CALL_MAX_SECONDS * 1000);
      },
      (error: unknown) => {
        if (
          !aliveRef.current ||
          viewRef.current?.id !== current.id ||
          viewRef.current?.phase !== "connecting"
        ) {
          engine.dispose();
          if (engineRef.current === engine) engineRef.current = null;
          return;
        }
        sendEvent("decline", { callId: current.id, from: info.role, reason: "microphone" });
        engine.dispose();
        if (engineRef.current === engine) engineRef.current = null;
        updateView({ id: current.id, phase: "error", message: micErrorMessage(error, "answer") });
      }
    );
  };

  const markIdle = () => {
    const info = infoRef.current;
    if (!info) return;
    void channelRef.current
      ?.track({ role: info.role, state: "idle", callId: null })
      .catch(() => undefined);
  };

  const decline = () => {
    const current = viewRef.current;
    const info = infoRef.current;
    if (current && current.phase === "incoming") {
      sendEvent("decline", { callId: current.id, from: info?.role || "tech", reason: "declined" });
    }
    clearCap();
    dropEngine();
    markIdle();
    updateView(null);
  };

  const hangUp = () => {
    const current = viewRef.current;
    const info = infoRef.current;
    if (current && (current.phase === "active" || current.phase === "connecting")) {
      sendEvent("end", { callId: current.id, from: info?.role || "tech" });
    }
    clearCap();
    dropEngine();
    markIdle();
    updateView(null);
  };

  const closeOverlay = () => {
    clearCap();
    dropEngine();
    markIdle();
    updateView(null);
  };

  if (!view) return null;

  const duration = view.connectedAt ? Math.max(0, Math.floor((now - view.connectedAt) / 1000)) : 0;
  const phase = view.phase;
  const callerLabel = view.caller === "office" ? "The office" : peerLabel;
  const iconTone =
    phase === "active"
      ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-300"
      : phase === "error"
        ? "border-red-400/35 bg-red-400/10 text-red-300"
        : phase === "incoming" || phase === "connecting"
          ? "border-primary/40 bg-primary/15 text-primary"
          : "border-white/15 bg-white/5 text-white/70";

  return (
    <CallBackdrop label="Incoming internet call">
      <span
        className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full border ${iconTone} ${
          phase === "incoming" ? "animate-pulse" : ""
        }`}
      >
        {phase === "connecting" ? (
          <Loader2 className="h-7 w-7 animate-spin" />
        ) : phase === "incoming" ? (
          <PhoneIncoming className="h-7 w-7" />
        ) : phase === "active" ? (
          <PhoneCall className="h-7 w-7" />
        ) : (
          <PhoneOff className="h-7 w-7" />
        )}
      </span>
      <p className="mt-4 text-[9px] font-black uppercase tracking-widest text-white/40">
        {phase === "incoming"
          ? "Incoming internet call"
          : phase === "connecting"
            ? "Internet call"
            : phase === "active"
              ? "Internet call"
              : "Internet call"}
      </p>
      <h2 className="mt-1 text-xl font-black uppercase leading-tight tracking-tight">
        {phase === "incoming"
          ? callerLabel
          : phase === "connecting"
            ? "Connecting…"
            : phase === "active"
              ? "Connected"
              : phase === "error"
                ? "Call not connected"
                : "Call ended"}
      </h2>
      <p className="mt-2 text-xs leading-relaxed text-white/60">
        {phase === "incoming"
          ? "is calling you over the internet. Answer to talk. No phone number is needed."
          : phase === "connecting"
            ? "Opening the internet audio link…"
            : phase === "active"
              ? `${callerLabel} · ${formatDuration(duration)}`
              : view.message || "Call ended."}
      </p>
      {phase === "active" && (
        <p className="mt-2 inline-flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-emerald-300">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
          Live · nothing is recorded
        </p>
      )}
      <p className="mt-3 text-[9px] font-bold uppercase tracking-widest text-white/30">
        Internet call · 10-minute limit · uses your microphone and internet data
      </p>

      <div className="mt-5">
        {phase === "incoming" ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={decline}
              className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/15 text-[10px] font-black uppercase tracking-widest text-white/80 transition-colors hover:border-rose-400/60 hover:text-rose-300"
            >
              <PhoneOff className="h-4 w-4" />
              Decline
            </button>
            <button
              type="button"
              onClick={answer}
              className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-500 text-[10px] font-black uppercase tracking-widest text-white transition-opacity hover:opacity-90"
            >
              <PhoneIncoming className="h-4 w-4" />
              Answer
            </button>
          </div>
        ) : phase === "connecting" ? (
          <button
            type="button"
            onClick={hangUp}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-rose-500 text-[10px] font-black uppercase tracking-widest text-white transition-opacity hover:opacity-90"
          >
            <PhoneOff className="h-4 w-4" />
            Cancel call
          </button>
        ) : phase === "active" ? (
          <button
            type="button"
            onClick={hangUp}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-rose-500 text-[10px] font-black uppercase tracking-widest text-white transition-opacity hover:opacity-90"
          >
            <PhoneOff className="h-4 w-4" />
            End call
          </button>
        ) : (
          <button
            type="button"
            onClick={closeOverlay}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-white/15 text-[10px] font-black uppercase tracking-widest text-white/80 transition-colors hover:border-primary/50 hover:text-primary"
          >
            Close
          </button>
        )}
      </div>
    </CallBackdrop>
  );
}
