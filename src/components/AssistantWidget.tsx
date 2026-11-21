"use client";

import React, { useEffect, useRef, useState } from "react";
import { Bot, ExternalLink, Loader2, MessageCircle, Send, Sparkles, Volume2, X } from "lucide-react";
import Image from "next/image";
import { BUSINESS_PHONE_DISPLAY } from "@/lib/business-contact";

type ProductCard = {
  id: string;
  name: string;
  price: number;
  category?: string | null;
  sub_category?: string | null;
  image_url?: string | null;
};

type ActionLink = { label: string; href: string };

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  products?: ProductCard[];
  links?: ActionLink[];
  source?: "ai" | "local";
};

const QUICK_PROMPTS = [
  "What are your hours?",
  "How much is a remote start?",
  "Book an install",
  "Do you carry dash cams?",
];

const STORAGE_KEY = "map_assistant_chat";

function money(value: number) {
  return `$${Number(value || 0).toFixed(2)}`;
}

export function AssistantWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [voiceReplies, setVoiceReplies] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) setMessages(JSON.parse(saved));
    } catch {
      // Ignore malformed session state.
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // Storage can be unavailable in private mode.
    }
  }, [messages]);

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => inputRef.current?.focus(), 150);
      return () => clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, loading]);

  const browserSpeak = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.slice(0, 900));
    utterance.rate = 1.02;
    window.speechSynthesis.speak(utterance);
  };

  const speak = async (message: ChatMessage) => {
    setSpeakingId(message.id);
    try {
      const response = await fetch("/api/assistant/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: message.content }),
      });
      if (response.status === 204) {
        browserSpeak(message.content);
        return;
      }
      const data = await response.json();
      if (!data?.audio) {
        browserSpeak(message.content);
        return;
      }
      const audio = new Audio(`data:${data.mime || "audio/mpeg"};base64,${data.audio}`);
      await audio.play();
    } catch {
      browserSpeak(message.content);
    } finally {
      setSpeakingId(null);
    }
  };

  const send = async (override?: string) => {
    const text = (override ?? input).trim();
    if (!text || loading) return;

    const userMessage: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: text };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setLoading(true);

    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages.map(({ role, content }) => ({ role, content })),
        }),
      });
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || "Assistant unavailable");

      const assistantMessage: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: data.reply || "I didn't catch that — could you rephrase?",
        products: data.products || [],
        links: data.links || [],
        source: data.source,
      };
      setMessages((prev) => [...prev, assistantMessage]);
      if (voiceReplies) speak(assistantMessage);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: `I'm having trouble connecting. Call or text ${BUSINESS_PHONE_DISPLAY} and we'll help right away.`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? "Close MAP Assistant" : "Open MAP Assistant"}
        className="fixed bottom-5 right-5 z-[70] flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-2xl shadow-primary/30 transition-transform hover:scale-105"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircle className="h-6 w-6" />}
      </button>

      {open && (
        <div className="fixed bottom-24 right-4 z-[70] flex h-[min(620px,calc(100vh-7rem))] w-[min(390px,calc(100vw-2rem))] flex-col overflow-hidden rounded-3xl border border-white/10 bg-background/95 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/15">
                <Sparkles className="h-4 w-4 text-primary" />
              </div>
              <div>
                <p className="text-sm font-black uppercase tracking-widest">MAP Assistant</p>
                <p className="text-[9px] font-bold uppercase tracking-widest text-foreground/40">
                  Products · Quotes · Booking · Payments
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setVoiceReplies((value) => !value)}
              aria-pressed={voiceReplies}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[8px] font-black uppercase tracking-widest transition-all ${
                voiceReplies
                  ? "border-primary/40 bg-primary/15 text-primary"
                  : "border-white/10 bg-white/5 text-foreground/50 hover:text-foreground"
              }`}
              title="Read replies aloud and send voice memos"
            >
              <Volume2 className="h-3 w-3" />
              Voice {voiceReplies ? "on" : "off"}
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {messages.length === 0 && (
              <div className="space-y-3">
                <div className="flex items-start gap-2">
                  <Bot className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <p className="text-sm text-foreground/80">
                    Ask me about gear, install pricing and timing, hours, booking, or payments. I can also send a voice reply.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => send(prompt)}
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[10px] font-bold text-foreground/70 hover:border-primary/40 hover:text-foreground"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => (
              <div key={message.id} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${
                    message.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "border border-white/10 bg-white/5 text-foreground/85"
                  }`}
                >
                  <p className="whitespace-pre-wrap leading-relaxed">{message.content}</p>

                  {message.role === "assistant" && message.products && message.products.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {message.products.slice(0, 4).map((product) => (
                        <div key={product.id} className="flex items-center gap-2 rounded-xl border border-white/10 bg-background/40 p-2">
                          <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-white/10">
                            {product.image_url && (
                              <Image src={product.image_url} alt={product.name} fill className="object-cover" sizes="36px" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] font-bold">{product.name}</p>
                            <p className="text-[10px] font-black text-primary">{money(product.price)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {message.role === "assistant" && message.links && message.links.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {message.links.map((link) => (
                        <a
                          key={link.href}
                          href={link.href}
                          className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2 py-1 text-[9px] font-black uppercase tracking-widest text-primary hover:bg-primary/20"
                        >
                          {link.label}
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      ))}
                    </div>
                  )}

                  {message.role === "assistant" && (
                    <button
                      type="button"
                      onClick={() => speak(message)}
                      className="mt-2 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest text-foreground/40 hover:text-primary"
                    >
                      {speakingId === message.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Volume2 className="h-3 w-3" />}
                      Voice memo
                    </button>
                  )}

                  {message.role === "assistant" && message.source === "local" && (
                    <p className="mt-1 text-[8px] font-bold uppercase tracking-widest text-foreground/25">
                      Local answers · add an AI key for free-form chat
                    </p>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-xs text-foreground/40">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Checking the catalog…
              </div>
            )}
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
            className="flex items-center gap-2 border-t border-white/10 p-3"
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Ask about gear, price, hours…"
              className="h-11 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 text-sm outline-none placeholder:text-foreground/30 focus:border-primary/40"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send message"
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-40"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        </div>
      )}
    </>
  );
}
