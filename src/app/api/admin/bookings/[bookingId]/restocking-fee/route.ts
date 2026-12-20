import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { chargeRestockingFee } from "@/lib/card-on-file";
import { logAudit } from "@/lib/audit-logger";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ bookingId: string }> }
) {
  const auth = await requireStaff(req, { permission: "appointments.charge_fee" });
  if ("response" in auth) return auth.response;

  const { bookingId } = await params;
  if (!bookingId) {
    return NextResponse.json({ error: "Booking id is required." }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const result = await chargeRestockingFee({
    bookingId,
    confirmedWithin24Hours: body?.confirmedWithin24Hours === true,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, requiresAction: result.requiresAction || false },
      { status: result.status || 400 }
    );
  }

  await logAudit({
    client: supabaseAdmin,
    action: "CHARGE_RESTOCKING_FEE",
    entityType: "booking",
    entityId: bookingId,
    metadata: {
      payment_intent_id: result.paymentIntentId,
      amount: result.amount,
      already_charged: result.alreadyCharged,
      charged_by: auth.session.userId,
    },
  });

  return NextResponse.json({
    success: true,
    paymentIntentId: result.paymentIntentId,
    amount: result.amount,
    alreadyCharged: result.alreadyCharged,
  });
}
