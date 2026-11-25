import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { cancelCustomerBooking } from "@/lib/customer-booking-cancel";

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
 * Cancels the customer's own appointment.
 *
 * The 24-hour window is decided from the appointment being cancelled, so the
 * $20 fee cannot be avoided by cancelling instead of rescheduling (or the other
 * way round), and a paid job can be cancelled even though PostgREST refuses to
 * update it.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ bookingId: string }> }
) {
  try {
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const { bookingId } = await params;
    const body = await request.json().catch(() => ({}));

    const result = await cancelCustomerBooking({
      userId: user.id,
      bookingId,
      reason: body?.reason ?? null,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Customer booking cancel error:", error);
    return NextResponse.json({ error: "Could not cancel the booking" }, { status: 500 });
  }
}
