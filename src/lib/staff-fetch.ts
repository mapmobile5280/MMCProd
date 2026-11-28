"use client";

import { supabase } from "./supabase";

/**
 * fetch() for the staff API routes.
 *
 * The hub session lives in an HttpOnly cookie now, so the browser attaches it
 * automatically on same-origin requests and nothing here touches the token. A
 * signed-in admin still authenticates with their Supabase access token.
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

  return fetch(input, { ...init, headers, credentials: "same-origin" });
}
