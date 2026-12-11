import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { birthdayProblem } from "@/lib/profile-requirements";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

/**
 * Checkout account creation. The customer is about to pay, so the account is
 * created confirmed and the browser signs in with the password they just chose.
 * Normal /register still uses the email-confirmation flow.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const fullName = String(body?.fullName || "").trim();
    const phoneDigits = String(body?.phone || "").replace(/\D/g, "");
    // Collected with the account when the customer signs up at checkout, so the
    // profile is complete and the payment can go ahead in the same step.
    const birthday = String(body?.birthday || "").trim().slice(0, 10);

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json({ error: "Password must be at least 6 characters" }, { status: 400 });
    }
    if (fullName.length < 2) {
      return NextResponse.json({ error: "Enter your full name" }, { status: 400 });
    }
    if (phoneDigits && phoneDigits.length !== 10) {
      return NextResponse.json({ error: "Enter a 10-digit phone number" }, { status: 400 });
    }
    if (birthday) {
      const birthdayIssue = birthdayProblem(birthday);
      if (birthdayIssue) {
        return NextResponse.json({ error: birthdayIssue }, { status: 400 });
      }
    }

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, role: "customer" },
    });

    if (error || !data.user) {
      const exists = /already|registered|exists/i.test(error?.message || "");
      return NextResponse.json(
        {
          error: exists
            ? "An account already exists for this email. Sign in instead."
            : error?.message || "Could not create your account",
        },
        { status: exists ? 409 : 400 }
      );
    }

    const parts = fullName.split(/\s+/);
    const { error: profileError } = await admin.from("profiles").upsert(
      {
        id: data.user.id,
        email,
        full_name: fullName,
        first_name: parts[0] || null,
        last_name: parts.slice(1).join(" ") || null,
        phone_number: phoneDigits || null,
        birthday: birthday || null,
        role: "customer",
        status: "active",
      },
      { onConflict: "id" }
    );

    if (profileError) {
      console.error("checkout-signup profile error:", profileError);
      // The auth user still exists and can sign in; ensure-profile will fill
      // the row on the next authenticated request.
    }

    // The profile row and its customer number come from the profiles protocol
    // (handle_new_user); this route only fills in contact details.
    return NextResponse.json({ userId: data.user.id, email });
  } catch (error) {
    console.error("checkout-signup error:", error);
    return NextResponse.json({ error: "Could not create your account" }, { status: 500 });
  }
}
