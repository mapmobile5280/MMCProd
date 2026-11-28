import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { callerKey, isSameOrigin, rateLimit } from "@/lib/request-guard";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Creates a customer account when Supabase cannot send the confirmation mail.
 *
 * The project still uses Supabase's built-in mailer, which allows only a couple
 * of messages an hour, so real signups fail with `over_email_send_rate_limit`
 * and the customer never gets an account. When (and only when) that mailer is
 * the blocker, the register page calls this route: the account is created
 * confirmed so the customer can start a job immediately, and the deferred
 * verification is recorded on the user and in the audit log.
 *
 * Off by default: only an explicit ALLOW_UNCONFIRMED_SIGNUP=1 turns it on, so
 * production keeps requiring email confirmation. While it stays off, a signup
 * whose confirmation mail cannot be sent fails loudly and creates no account.
 */
export async function POST(request: NextRequest) {
  try {
    if (process.env.ALLOW_UNCONFIRMED_SIGNUP !== "1") {
      return NextResponse.json(
        {
          error:
            "We couldn't send your confirmation email, so no account was created. " +
            "Please try again in a few minutes, or email support@mapmobileco.com and we'll set it up for you.",
        },
        { status: 503 }
      );
    }

    if (!isSameOrigin(request)) {
      return NextResponse.json({ error: "Cross-site request refused" }, { status: 403 });
    }

    const limit = rateLimit(`signup-fallback:${callerKey(request)}`, 5, 10 * 60_000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many sign-up attempts. Please try again in a few minutes." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
      );
    }

    const body = await request.json().catch(() => ({}));
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const fullName = String(body?.fullName || "").trim().slice(0, 120);

    if (!EMAIL.test(email)) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json(
        { error: "Choose a password with at least 8 characters." },
        { status: 400 }
      );
    }

    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        role: "customer",
        email_verification: "deferred_mailer_unavailable",
      },
    });

    if (error || !data?.user) {
      const message = error?.message || "Could not create the account.";
      return NextResponse.json(
        {
          error: /already|exists|registered/i.test(message)
            ? "An account with this email already exists. Try signing in instead."
            : message,
        },
        { status: 409 }
      );
    }

    const { error: auditError } = await supabaseAdmin.from("audits").insert({
      performed_by: null,
      action: "SIGNUP_AUTO_CONFIRMED",
      entity_type: "user",
      entity_id: data.user.id,
      metadata: {
        source: "signup_fallback",
        reason: "mailer_unavailable",
        email,
      },
    });
    if (auditError) console.error("Signup audit write failed:", auditError.message);

    return NextResponse.json({ ok: true, userId: data.user.id });
  } catch (error) {
    console.error("Signup fallback error:", error);
    return NextResponse.json({ error: "Could not create the account." }, { status: 500 });
  }
}
