import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireOperator } from "@/lib/admin-auth";
import { normalizePromoCode } from "@/lib/promo";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "promos.view" });
  if (!auth.ok) return auth.response;

  const { data: codes, error } = await supabase
    .from("promo_codes")
    .select(
      "id, code, kind, value, min_subtotal, starts_at, ends_at, max_redemptions, per_customer_limit, active, customer_id, email, source, note, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const { data: redemptions } = await supabase
    .from("promo_redemptions")
    .select("promo_id, discount_amount, status");

  const usage = new Map<string, { count: number; discount: number }>();
  for (const row of redemptions || []) {
    if (row.status !== "completed") continue;
    const current = usage.get(row.promo_id) || { count: 0, discount: 0 };
    current.count += 1;
    current.discount += Number(row.discount_amount || 0);
    usage.set(row.promo_id, current);
  }

  return NextResponse.json(
    {
      promos: (codes || []).map((code) => ({
        ...code,
        value: Number(code.value),
        min_subtotal: Number(code.min_subtotal),
        redemptions: usage.get(code.id)?.count || 0,
        discountGiven: Math.round((usage.get(code.id)?.discount || 0) * 100) / 100,
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "promos.manage" });
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  const code = normalizePromoCode(body.code);
  if (code.length < 4) {
    return NextResponse.json({ error: "Give the code at least 4 characters" }, { status: 400 });
  }

  const kind = body.kind === "fixed" ? "fixed" : "percent";
  const value = Number(body.value);
  if (!Number.isFinite(value) || value <= 0) {
    return NextResponse.json({ error: "Value must be greater than zero" }, { status: 400 });
  }
  if (kind === "percent" && value > 100) {
    return NextResponse.json({ error: "A percentage cannot exceed 100" }, { status: 400 });
  }

  const minSubtotal = Math.max(0, Number(body.minSubtotal) || 0);
  const perCustomerLimit = Math.max(1, Math.floor(Number(body.perCustomerLimit) || 1));
  const maxRedemptions =
    body.maxRedemptions == null || body.maxRedemptions === ""
      ? null
      : Math.max(1, Math.floor(Number(body.maxRedemptions)));

  const { data, error } = await supabase
    .from("promo_codes")
    .insert({
      code,
      kind,
      value,
      min_subtotal: minSubtotal,
      starts_at: body.startsAt ? new Date(body.startsAt).toISOString() : new Date().toISOString(),
      ends_at: body.endsAt ? new Date(body.endsAt).toISOString() : null,
      max_redemptions: maxRedemptions,
      per_customer_limit: perCustomerLimit,
      active: body.active !== false,
      source: "campaign",
      email: body.email ? String(body.email).trim().toLowerCase() : null,
      note: body.note ? String(body.note).slice(0, 200) : null,
    })
    .select()
    .single();

  if (error) {
    const message = error.code === "23505" ? "That code already exists" : error.message;
    return NextResponse.json({ error: message }, { status: 400 });
  }

  return NextResponse.json({ promo: data }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "promos.manage" });
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const id = body?.id ? String(body.id) : "";
  if (!id) return NextResponse.json({ error: "Code id required" }, { status: 400 });

  const update: Record<string, unknown> = {};
  if (typeof body.active === "boolean") update.active = body.active;
  if (body.endsAt !== undefined) {
    update.ends_at = body.endsAt ? new Date(body.endsAt).toISOString() : null;
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("promo_codes")
    .update(update)
    .eq("id", id)
    .select("id, active, ends_at")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({ promo: data }, { headers: { "Cache-Control": "no-store" } });
}
