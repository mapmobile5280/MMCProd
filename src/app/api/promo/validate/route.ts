import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { guardPaymentRequest } from "@/lib/payment-guard";
import { resolvePromo } from "@/lib/promo";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Cart-side check. The subtotal here only drives what the cart shows; the
 * authoritative subtotal is recalculated from the database inside
 * /api/create-payment-intent before any money is charged.
 */
export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, { bucket: "promo-validate", limit: 20 });
  if (blocked) return blocked;

  let body: { code?: string; productSubtotal?: number };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const productSubtotal = Number(body.productSubtotal);
  if (!Number.isFinite(productSubtotal) || productSubtotal < 0) {
    return NextResponse.json({ error: "A valid product subtotal is required" }, { status: 400 });
  }

  let userId: string | null = null;
  let email: string | null = null;

  const header = request.headers.get("authorization") || "";
  if (header.toLowerCase().startsWith("bearer ")) {
    const token = header.slice(7).trim();
    if (token) {
      const { data } = await supabase.auth.getUser(token);
      userId = data?.user?.id || null;
      email = data?.user?.email || null;
    }
  }

  const result = await resolvePromo(supabase, body.code, { productSubtotal, userId, email });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json(
    {
      code: result.promo.code,
      discount: result.discount,
      kind: result.promo.kind,
      value: result.promo.value,
      expiresAt: result.promo.ends_at,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
