import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { verifyBookingToken } from "@/lib/booking-access";
import { getCustomerNumber } from "@/lib/customer-number";
import { promoteGuestBookings } from "@/lib/guest-profile";
import { checkRateLimit } from "@/lib/rate-limit";

const MIN_PASSWORD = 8;

/**
 * Converts a verified guest session into an account.
 *
 * The caller proves control of the booking with the tracking token that only
 * code verification issues, and the code was emailed to the booking's address —
 * so that address is confirmed by possession, which is why the new auth user is
 * created confirmed. The email is taken from the booking, never the request, and
 * only this booking is linked: other orders on the address still need their own
 * proof via /auth/claim.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const bookingId = String(body?.bookingId ?? "");
    const token = String(body?.token ?? "");
    const password = String(body?.password ?? "");

    if (!bookingId || !token) {
      return NextResponse.json({ error: "Open your order first" }, { status: 401 });
    }

    if (password.length < MIN_PASSWORD) {
      return NextResponse.json(
        { error: `Choose a password of at least ${MIN_PASSWORD} characters` },
        { status: 400 }
      );
    }

    const tokenIsValid = await verifyBookingToken(bookingId, token);
    if (!tokenIsValid) {
      return NextResponse.json({ error: "That tracking link has expired" }, { status: 401 });
    }

    const limit = await checkRateLimit(`guest-enroll:${bookingId}`, 5, 30 * 60 * 1000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many attempts. Try again later." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
      );
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("id, user_id, customer_email, customer_legal_name, vehicle_year, vehicle_make, vehicle_model, service_address")
      .eq("id", bookingId)
      .maybeSingle();

    if (bookingError) {
      console.error("guest enroll booking error:", bookingError);
      return NextResponse.json({ error: "Could not open that order" }, { status: 500 });
    }

    if (!booking) {
      return NextResponse.json({ error: "Could not open that order" }, { status: 404 });
    }

    if (booking.user_id) {
      return NextResponse.json(
        { error: "This order already belongs to an account. Sign in instead." },
        { status: 409 }
      );
    }

    const email = String(booking.customer_email || "").trim().toLowerCase();
    if (!email) {
      return NextResponse.json(
        { error: "This order has no email on file. Contact us to add one." },
        { status: 409 }
      );
    }

    const fullName = String(booking.customer_legal_name || "Customer").trim();
    const parts = fullName.split(/\s+/);

    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName, role: "customer" },
    });

    if (createError || !created?.user) {
      const exists = /already|registered|exists/i.test(createError?.message || "");
      return NextResponse.json(
        {
          error: exists
            ? "An account already exists for this email. Sign in with your email instead."
            : createError?.message || "Could not create your account",
        },
        { status: exists ? 409 : 400 }
      );
    }

    // The profiles trigger creates the row and its customer number; fill in the
    // contact details it could not know about.
    await supabaseAdmin
      .from("profiles")
      .upsert(
        {
          id: created.user.id,
          email,
          full_name: fullName,
          first_name: parts[0] || null,
          last_name: parts.slice(1).join(" ") || null,
          role: "customer",
          status: "active",
        },
        { onConflict: "id" }
      );

    const customerNumber = await getCustomerNumber(supabaseAdmin, created.user.id);

    const { error: linkError } = await supabaseAdmin
      .from("bookings")
      .update({
        user_id: created.user.id,
        ...(customerNumber ? { customer_number: customerNumber } : {}),
      })
      .eq("id", booking.id)
      .is("user_id", null);

    if (linkError) {
      console.error("guest enroll link error:", linkError);
      return NextResponse.json({ error: "Account created, but the order could not be linked" }, { status: 500 });
    }

    const promoted = await promoteGuestBookings(supabaseAdmin, {
      userId: created.user.id,
      bookings: [booking],
    });

    return NextResponse.json({
      userId: created.user.id,
      email,
      customerNumber,
      vehicles: promoted.vehicles,
      addresses: promoted.addresses,
    });
  } catch (error) {
    console.error("guest enroll error:", error);
    return NextResponse.json({ error: "Could not create your account" }, { status: 500 });
  }
}
