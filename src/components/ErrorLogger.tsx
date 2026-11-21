"use client";

import { useEffect } from "react";

/**
 * Forwards uncaught browser errors to /api/errors. Failures inside React
 * renders are reported by ErrorReporter; this catches the rest (async throws,
 * failed chunks) that otherwise vanish after the page goes blank.
 */
export default function ErrorLogger() {
  useEffect(() => {
    const send = (message: string, stack?: string) => {
      if (!message) return;
      const payload = JSON.stringify({
        message: message.slice(0, 900),
        stack: stack?.slice(0, 3000),
        url: typeof location !== "undefined" ? location.pathname : null,
      });
      // keepalive lets the report survive the navigation that follows a crash
      fetch("/api/errors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    };

    const onError = (event: ErrorEvent) => {
      send(event.message || "window error", event.error?.stack);
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message =
        typeof reason === "string" ? reason : reason?.message || "unhandled promise rejection";
      send(message, reason?.stack);
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
