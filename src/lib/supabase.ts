"use client";

import { createBrowserClient } from "@supabase/ssr";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/**
 * Browser Supabase client.
 *
 * Sessions live in cookies rather than localStorage so the server can see
 * them — the /admin and /dashboard guards read the same cookie. Importing this
 * anywhere returns the same instance, so auth state stays consistent.
 */
export const supabase = createBrowserClient(supabaseUrl, supabaseAnonKey, {
  cookieOptions: {
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  },
});
