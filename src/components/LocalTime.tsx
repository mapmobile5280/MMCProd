"use client";

import { useEffect, useState } from "react";
import { formatActivity, formatRecord } from "@/lib/datetime";

/**
 * An instant, shown on the reader's own clock.
 *
 * Server-rendered pages cannot know the reader's zone, so the first paint uses
 * the shop's clock (deterministic on the server and in the browser) and the
 * moment the component mounts it re-renders in the viewer's zone, zone name
 * included. `suppressHydrationWarning` covers the intentional difference.
 */
export function LocalTime({
  value,
  className,
  recordFallback = true,
}: {
  value?: string | null;
  className?: string;
  /** Set false to render nothing at all when the value is missing. */
  recordFallback?: boolean;
}) {
  const [text, setText] = useState(() => (recordFallback ? formatRecord(value) : ""));

  useEffect(() => {
    const local = formatActivity(value);
    setText(local);
  }, [value]);

  if (!value) return recordFallback ? <span className={className}>—</span> : null;

  return (
    <time dateTime={String(value)} className={className} suppressHydrationWarning>
      {text}
    </time>
  );
}

/** Just the viewer-local clock time of an instant, e.g. "12:34 AM MST". */
export function LocalClock({ value, className }: { value?: string | null; className?: string }) {
  const [text, setText] = useState(() => "");

  useEffect(() => {
    if (!value) return;
    const date = new Date(value);
    setText(
      Number.isNaN(date.getTime())
        ? ""
        : date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    );
  }, [value]);

  if (!value) return null;
  return (
    <time dateTime={String(value)} className={className} suppressHydrationWarning>
      {text}
    </time>
  );
}
