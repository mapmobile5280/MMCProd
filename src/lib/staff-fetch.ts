"use client";

import { supabase } from "./supabase";

/**
 * fetch() for the staff API routes. It attaches the signed-in user's Supabase
 * access token or, for map-ID technicians, the short-lived hub session token.
 * The routes require one of those credentials plus a staff role.
 */
export async function staffFetch(input: string, init: RequestInit = {}) {
  const { data: { session } } = await supabase.auth.getSession();

  const headers: Record<string, string> = {
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };

  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  if (typeof localStorage !== "undefined") {
    try {
      const saved = localStorage.getItem("tech_auth_session");
      const parsed = saved ? JSON.parse(saved) : null;
      if (parsed?.token && Number(parsed.expiresAt) > Date.now()) {
        headers["x-tech-session"] = parsed.token;
      }
    } catch {
      // A corrupt local session should not break the request; the API will 401.
    }
  }

  return fetch(input, { ...init, headers });
}
