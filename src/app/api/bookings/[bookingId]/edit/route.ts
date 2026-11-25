import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { applyCustomerBookingEdit } from "@/lib/customer-booking-edit";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function getUser(request: NextRequest) {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabase.auth.getUser(header.slice(7).trim());
  return data?.user ?? null;
}

/**
 * Saves a customer's own edit to their booking: the appointment and/or the
 * details around it, in one write.
 *
 * Both halves are settled here because a paid job cannot be updated through
 * PostgREST at all (bookings_update_self requires an unpaid/partial job). Doing
 * the move in one request and the rest in the browser used to move the
 * appointment and then lose the other changes. The late-change fee is decided
 * from the appointment being moved, so rescheduling yourself never avoids it.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ bookingId: string }> }
) {
  try {
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const { bookingId } = await params;
    const body = await request.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: "A date and time are required" }, { status: 400 });
    }

    const result = await applyCustomerBookingEdit({
      userId: user.id,
      bookingId,
      bookingDate: body.bookingDate ?? null,
      scheduledTime: body.scheduledTime ?? null,
      updates: body.updates ?? null,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Customer booking edit error:", error);
    return NextResponse.json({ error: "Could not save the booking" }, { status: 500 });
  }
}
