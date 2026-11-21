import { NextRequest, NextResponse } from "next/server";
import { guardPaymentRequest } from "@/lib/payment-guard";
import { recordAppError } from "@/lib/app-errors";

export const dynamic = "force-dynamic";

/**
 * Browser error sink. Client crashes that never reach the server (a failed
 * hydration, a thrown render) land here so they are visible later.
 */
export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, {
    bucket: "app-errors",
    limit: 30,
    windowMs: 60_000,
  });
  if (blocked) return blocked;

  const body = await request.json().catch(() => ({}));
  const message = String(body?.message || "").trim();
  if (!message) {
    return NextResponse.json({ error: "message is required" }, { status: 400 });
  }

  await recordAppError(message, {
    stack: body?.stack ? String(body.stack) : null,
    url: body?.url ? String(body.url) : null,
    context: { source: "browser" },
  });

  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
