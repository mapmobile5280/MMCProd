"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/lib/supabase";
import { Car, Loader2, Lock, MessageSquare, Send, Sparkles, X } from "lucide-react";
import { formatFixAge, type TrackingPayload } from "@/lib/tech-tracking";
import { parseVoiceBody } from "@/lib/voice-notes";
import { VoiceNote } from "@/components/VoiceNote";
import { InternetCallButton } from "@/components/InternetCall";

type Message = {
  id: string;
  sender_role: "tech" | "customer" | "office";
  sender_name: string | null;
  body: string;
  created_at: string;
};

/**
 * Who is coming, in the customer's hands.
 *
 * The map answers "where is my technician"; this answers "who is it, and can I
 * reach them". Name, vehicle, arrival, window and one personal line about the
 * crew member sit above a chat that is live until the technician is on site.
 * Arrival closes it: the thread stays readable as the record of the visit, but
 * nothing more can be written to it.
 */
export function TechProfileSheet({
  data,
  label,
  etaText,
  distanceText,
  bookingId,
  messagesEnabled,
  callPath,
  onClose,
}: {
  data: TrackingPayload;
  label: string;
  etaText: string;
  distanceText: string | null;
  bookingId: string;
  /** The public token view has no session, so it can call but not chat. */
  messagesEnabled: boolean;
  /** Public tracking link: the token is the call credential instead of a session. */
  callPath?: string;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [archived, setArchived] = useState(false);
  const [loading, setLoading] = useState(messagesEnabled);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const chatRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const tech = data.tech;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!messagesEnabled) return;
    let cancelled = false;

    const load = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch(`/api/bookings/${bookingId}/messages`, {
        headers: session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {},
        cache: "no-store",
      });
      const body = await res.json().catch(() => ({}));
      if (cancelled) return;
      if (res.ok) {
        setMessages(Array.isArray(body.messages) ? body.messages : []);
        setArchived(Boolean(body.archived));
        setError(null);
      }
      setLoading(false);
    };

    void load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bookingId, messagesEnabled]);

  useEffect(() => {
    if (!archived && labelsArrived(data)) setArchived(true);
  }, [data, archived]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch(`/api/bookings/${bookingId}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ body }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (payload?.archived) setArchived(true);
        setError(payload?.error || "Could not send the message");
        return;
      }
      setMessages((current) => [...current, payload.message as Message]);
      setDraft("");
      setError(null);
    } catch {
      setError("Could not send the message");
    } finally {
      setSending(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[10001] flex items-end justify-center bg-black/60 backdrop-blur-sm">
      <button type="button" aria-label="Close technician profile" className="absolute inset-0" onClick={onClose} />
      <div className="relative w-full max-w-lg overflow-hidden rounded-t-[2rem] border border-white/10 bg-[#0a141a] text-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/20 text-base font-black uppercase text-primary">
              {tech?.initials || <Car className="h-6 w-6" />}
            </div>
            <div className="min-w-0">
              <p className="text-[9px] font-black uppercase tracking-widest text-primary/80">
                {label}
              </p>
              <p className="truncate text-lg font-black uppercase leading-tight tracking-tight">
                {tech?.name || "Technician assigned"}
              </p>
              <p className="truncate text-[10px] font-bold uppercase tracking-widest text-white/40">
                {tech?.mapId ? `Tech ${tech.mapId}` : "Mobile install crew"}
                {data.vehicle?.label ? ` · ${data.vehicle.label}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close technician profile"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 text-white/60 hover:text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70dvh] overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-3 gap-2">
            <Detail label="Arriving" value={etaText} />
            <Detail label="Distance" value={distanceText || "—"} />
            <Detail label="Window" value={data.appointment?.window || "Confirmed"} />
          </div>
          <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
            <Car className="h-4 w-4 shrink-0 text-primary" />
            <p className="truncate text-[11px] font-black uppercase tracking-wide text-white/85">
              {data.vehicle?.label || "Mobile install crew"}
              {data.vehicle?.type ? ` · ${data.vehicle.type}` : ""}
            </p>
          </div>

          {tech?.funFact ? (
            <div className="mt-3 rounded-2xl border border-primary/25 bg-primary/[0.07] p-3">
              <p className="flex items-center gap-1.5 text-[8px] font-black uppercase tracking-widest text-primary">
                <Sparkles className="h-3 w-3" /> About {firstName(tech.name)}
              </p>
              <p className="mt-1 text-[12px] font-semibold leading-snug text-white/80">
                {tech.funFact}
              </p>
            </div>
          ) : null}

          {/* Reach the technician: an internet call inside the app, or the chat. */}
          <div className="mt-3 grid grid-cols-2 gap-2">
            {tech ? (
              <InternetCallButton
                bookingId={bookingId}
                callPath={callPath}
                peerLabel={tech.name || "your technician"}
                label="Internet call"
                className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-primary text-[10px] font-black uppercase tracking-widest text-primary-foreground transition-opacity hover:opacity-90"
              />
            ) : (
              <span className="flex h-12 items-center justify-center rounded-2xl border border-white/10 text-[10px] font-black uppercase tracking-widest text-white/30">
                Call unavailable
              </span>
            )}
            <button
              type="button"
              disabled={!messagesEnabled}
              onClick={() => {
                chatRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                if (!archived) inputRef.current?.focus();
              }}
              className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-white/15 text-[10px] font-black uppercase tracking-widest text-white/80 transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
            >
              <MessageSquare className="h-4 w-4" /> Message
            </button>
          </div>

          {messagesEnabled ? (
            <div ref={chatRef} className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03]">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
                <p className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-white/50">
                  {archived ? <Lock className="h-3 w-3" /> : <MessageSquare className="h-3 w-3" />}
                  {archived ? "Chat archived" : "Message your technician"}
                </p>
                <span className="text-[8px] font-bold uppercase tracking-widest text-white/35">
                  {archived ? "On site" : "Open until arrival"}
                </span>
              </div>

              <div ref={listRef} className="max-h-44 space-y-2 overflow-y-auto px-3 py-2">
                {loading ? (
                  <p className="flex items-center gap-2 py-2 text-[10px] font-bold uppercase tracking-widest text-white/35">
                    <Loader2 className="h-3 w-3 animate-spin" /> Loading messages
                  </p>
                ) : messages.length === 0 ? (
                  <p className="py-2 text-[11px] text-white/40">
                    {archived
                      ? "No messages were sent before arrival."
                      : "Ask about parking, the gate code or where you left the keys."}
                  </p>
                ) : (
                  messages.map((message) => (
                    <div
                      key={message.id}
                      className={`max-w-[85%] rounded-2xl px-3 py-2 text-[12px] leading-snug ${
                        message.sender_role === "customer"
                          ? "ml-auto bg-primary text-primary-foreground"
                          : "bg-white/10 text-white/85"
                      }`}
                    >
                      <p className="text-[8px] font-black uppercase tracking-widest opacity-60">
                        {message.sender_role === "customer"
                          ? "You"
                          : message.sender_role === "office"
                            ? "Office"
                            : message.sender_name || "Technician"}
                      </p>
                      {parseVoiceBody(message.body) ? (
                        <VoiceNote
                          bookingId={bookingId}
                          body={message.body}
                          mine={message.sender_role === "customer"}
                        />
                      ) : (
                        <p className="mt-0.5 whitespace-pre-wrap">{message.body}</p>
                      )}
                    </div>
                  ))
                )}
              </div>

              {!archived && (
                <form
                  className="flex items-center gap-2 border-t border-white/10 p-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void send();
                  }}
                >
                  <input
                    ref={inputRef}
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder="Write a message"
                    aria-label="Message the technician"
                    className="h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 text-[12px] text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-primary/40"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draft.trim()}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
                    aria-label="Send message"
                  >
                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </button>
                </form>
              )}

              {error ? (
                <p className="px-3 pb-2 text-[10px] font-bold uppercase tracking-widest text-amber-300">
                  {error}
                </p>
              ) : null}
            </div>
          ) : (
            <p className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-[11px] text-white/45">
              Sign in to message from here, or use the internet call button above.
            </p>
          )}

          <p className="mt-3 text-center text-[9px] font-bold uppercase tracking-widest text-white/30">
            Position {formatFixAge(data.fix?.updatedAt)}
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
      <p className="text-[8px] font-black uppercase tracking-widest text-white/35">{label}</p>
      <p className="mt-0.5 truncate text-[11px] font-black uppercase text-white/85">{value}</p>
    </div>
  );
}

function firstName(name: string) {
  return name.split(/\s+/)[0] || "the crew";
}

function labelsArrived(data: TrackingPayload) {
  return (
    data.arrived ||
    ["arrived", "in_progress", "completed"].includes(String(data.phase || ""))
  );
}
