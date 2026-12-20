import { NextRequest, NextResponse } from "next/server";
import { requireOperator } from "@/lib/admin-auth";
import { collectOwedLateChangeFees } from "@/lib/card-on-file";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const dynamic = "force-dynamic";

/**
 * Explicit settlement of late-change fees.
 *
 * The database stamps any appointment moved inside 24 hours, including a move
 * made straight through PostgREST that never reached a server route. Those jobs
 * owe the $20 but nothing has charged them, so an operator settles them here —
 * one job when a booking id is given, otherwise every job that is owed and still
 * inside its settlement window. Collection never happens as a side effect of
 * reading a page.
 */
export async function POST(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "appointments.charge_fee" });
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => ({}));
  const bookingId = body?.bookingId ? String(body.bookingId) : null;

  const result = await collectOwedLateChangeFees({ bookingId, limit: 25 });

  if (result.collectedBookingIds.length > 0) {
    const { error } = await supabaseAdmin.from("audits").insert(
      result.collectedBookingIds.map((id) => ({
        performed_by: auth.operator.id,
        action: "CHARGE_RESTOCKING_FEE",
        entity_type: "booking",
        entity_id: id,
        metadata: {
          source: "late_change_settlement",
          detail: "Collected the $20 late-change fee from the card on file",
          operator_email: auth.operator.email,
          operator_role: auth.operator.role,
        },
      }))
    );
    if (error) console.error("Late-change settlement audit write failed:", error.message);
  }

  return NextResponse.json(
    { ok: true, ...result },
    { headers: { "Cache-Control": "no-store" } }
  );
}
