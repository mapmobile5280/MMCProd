import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getAvailableSlotsForDate } from "@/lib/availability-server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const date = String(request.nextUrl.searchParams.get("date") || "").trim();
  const parsed = Date.parse(`${date}T00:00:00.000Z`);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed)) {
    return NextResponse.json({ error: "A valid date is required" }, { status: 400 });
  }

  try {
    const slots = await getAvailableSlotsForDate(supabaseAdmin, date);
    return NextResponse.json(
      { date, slots },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Availability lookup failed:", error);
    return NextResponse.json(
      { error: "Could not load appointment times. Please try again." },
      { status: 500 }
    );
  }
}
