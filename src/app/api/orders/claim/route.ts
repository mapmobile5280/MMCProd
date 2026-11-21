import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getCustomerNumber } from "@/lib/customer-number";
import { claimableGuestOrderIds, normalizeEmail } from "@/lib/claim-orders";
import { promoteGuestBookings } from "@/lib/guest-profile";
import { checkRateLimit } from "@/lib/rate-limit";

const CLAIM_BATCH = 1000;

/**
 * Attaches the caller's own guest orders to their account.
 *
 * Identity comes from the session cookie, which exists only after the customer
 * followed a magic link sent to that address — the request body is never read,
 * so a typed email cannot claim anything. Orders that already belong to
 * somebody (user_id set) are left alone by the `is(user_id, null)` filter.
 */
export async function POST() {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Sign in with the emailed link first" }, { status: 401 });
    }

    if (!user.email || !user.email_confirmed_at) {
      return NextResponse.json(
        { error: "Confirm your email before saving orders to this account" },
        { status: 403 }
      );
    }

    const limit = await checkRateLimit(`orders-claim:${user.id}`, 10, 10 * 60 * 1000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many attempts. Try again shortly." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
      );
    }

    const { data: guestOrders, error: fetchError } = await supabaseAdmin
      .from("bookings")
      .select("id, user_id, customer_email")
      .is("user_id", null)
      .not("customer_email", "is", null)
      .order("created_at", { ascending: false })
      .limit(CLAIM_BATCH);

    if (fetchError) {
      console.error("orders/claim fetch error:", fetchError);
      return NextResponse.json({ error: "Could not look up your orders" }, { status: 500 });
    }

    const ids = claimableGuestOrderIds(guestOrders ?? [], normalizeEmail(user.email));
    if (ids.length === 0) {
      return NextResponse.json({ claimed: 0, customerNumber: null });
    }

    // Ownership is proven, so the orders can inherit the account's number. The
    // number itself still comes from the profiles protocol, never from here.
    const customerNumber = await getCustomerNumber(supabaseAdmin, user.id);

    const { data: claimed, error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        user_id: user.id,
        ...(customerNumber ? { customer_number: customerNumber } : {}),
      })
      .in("id", ids)
      .is("user_id", null)
      .select("id, vehicle_year, vehicle_make, vehicle_model, service_address");

    if (updateError) {
      console.error("orders/claim update error:", updateError);
      return NextResponse.json({ error: "Could not save your orders" }, { status: 500 });
    }

    // Conversion also seeds the vehicle and address books from the booking, so
    // the account is useful immediately and the customer can add more from there.
    const promoted = await promoteGuestBookings(supabaseAdmin, {
      userId: user.id,
      bookings: claimed ?? [],
    });

    return NextResponse.json({
      claimed: claimed?.length ?? 0,
      customerNumber,
      vehicles: promoted.vehicles,
      addresses: promoted.addresses,
    });
  } catch (error) {
    console.error("orders/claim error:", error);
    return NextResponse.json({ error: "Could not save your orders" }, { status: 500 });
  }
}
