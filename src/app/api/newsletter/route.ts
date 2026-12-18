import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { callerKey, isSameOrigin } from "@/lib/request-guard";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 254;

/** Stores a newsletter email. One address is stored once. */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  }

  const limit = await checkRateLimit(`newsletter:${callerKey(request)}`, 5, 10 * 60 * 1000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many attempts. Try again in a few minutes." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  if (typeof body.website === "string" && body.website.trim() !== "") {
    return NextResponse.json({ ok: true });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL_PATTERN.test(email) || email.length > MAX_EMAIL) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const { error } = await supabaseAdmin.from("newsletter_subscribers").upsert(
    { email, source: "home_newsletter" },
    { onConflict: "email", ignoreDuplicates: true }
  );

  if (error) {
    console.error("Newsletter subscribe failed:", error);
    return NextResponse.json(
      { error: "We could not save your email. Please try again later." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
