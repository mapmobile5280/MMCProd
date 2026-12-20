import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { isSameOrigin, isMutatingMethod } from "@/lib/request-guard";
import { runErpAction } from "@/lib/erp/actions";
import { resolveErpIdentity } from "@/lib/erp/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Every ERP write lands here: the console session is verified, the ERP role is
 * resolved server-side, and the action re-checks that role for its own screen.
 */
export async function POST(request: Request) {
  if (isMutatingMethod(request.method) && !isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const auth = await requireStaff(request, { permission: "erp.access" });
  if ("response" in auth) return auth.response;

  const identity = await resolveErpIdentity({ id: auth.session.userId });
  if (!identity) {
    return NextResponse.json({ error: "Your role has no ERP access." }, { status: 403 });
  }
  if (!identity.active) {
    return NextResponse.json({ error: "ERP access is disabled for this employee." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as {
    action?: string;
    screen?: string;
    fields?: Record<string, string>;
  } | null;

  if (!body?.action) {
    return NextResponse.json({ error: "Missing action" }, { status: 400 });
  }

  const result = await runErpAction(
    body.action,
    {
      sub: identity.userId,
      emp: identity.employeeNumber,
      role: identity.role,
      store: identity.store,
    },
    body.fields ?? {}
  );
  return NextResponse.json(result, { status: result.tone === "error" ? 400 : 200 });
}
