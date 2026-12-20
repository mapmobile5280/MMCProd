import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isSameOrigin, isMutatingMethod } from "@/lib/request-guard";
import { defaultErpRole, isErpRole, ERP_ROLES, ERP_ROLE_LABELS } from "@/lib/erp/rbac";
import { isStaffAccountRole } from "@/lib/roles";
import { DIGITS_ONLY, hashPin } from "@/lib/erp/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Terminal credentials for an existing staff profile, additive only: this never
 * edits profiles.role. Admin-only, and the PIN hash is never returned.
 */
const STORES = ["DEN", "LKW", "AUR", "WST"];

export async function GET(request: Request) {
  const auth = await requireStaff(request, { permission: "staff.erp_credentials" });
  if ("response" in auth) return auth.response;

  const userId = new URL(request.url).searchParams.get("userId");
  if (!userId) return NextResponse.json({ error: "Missing userId" }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from("erp_user_credentials")
    .select("employee_number, store_code, erp_role, commission_tier, erp_active, pin_hash")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    credential: data
      ? {
          employee_number: data.employee_number,
          store_code: data.store_code,
          erp_role: data.erp_role,
          commission_tier: Number(data.commission_tier ?? 0),
          erp_active: data.erp_active,
          hasPin: Boolean(data.pin_hash),
        }
      : null,
    roles: ERP_ROLES.map((role) => ({ value: role, label: ERP_ROLE_LABELS[role] })),
    stores: STORES,
  });
}

export async function POST(request: Request) {
  if (isMutatingMethod(request.method) && !isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const auth = await requireStaff(request, { permission: "staff.erp_credentials" });
  if ("response" in auth) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    userId?: string;
    employee_number?: string;
    pin?: string;
    store_code?: string;
    commission_tier?: number | string;
    erp_role?: string;
    erp_active?: boolean;
  } | null;

  if (!body?.userId) return NextResponse.json({ error: "Missing userId" }, { status: 400 });

  const { data: profile, error: profileError } = await supabaseAdmin
    .from("profiles")
    .select("id, role, full_name, email")
    .eq("id", body.userId)
    .maybeSingle();

  if (profileError) return NextResponse.json({ error: profileError.message }, { status: 500 });
  if (!profile) return NextResponse.json({ error: "Staff profile not found" }, { status: 404 });
  if (!isStaffAccountRole(profile.role)) {
    return NextResponse.json({ error: "ERP credentials are only for staff accounts." }, { status: 403 });
  }

  const employeeNumber = (body.employee_number ?? "").replace(/\D/g, "");
  if (!DIGITS_ONLY.test(employeeNumber)) {
    return NextResponse.json({ error: "Employee number must be 3-12 digits." }, { status: 400 });
  }

  const pin = (body.pin ?? "").replace(/\D/g, "");
  if (pin && !DIGITS_ONLY.test(pin)) {
    return NextResponse.json({ error: "PIN must be 3-12 digits." }, { status: 400 });
  }

  const erpRole = isErpRole(body.erp_role) ? body.erp_role : defaultErpRole(profile.role) ?? "SALESPERSON";
  const store = STORES.includes(body.store_code ?? "") ? body.store_code! : "DEN";
  const tier = Number(body.commission_tier ?? 0);

  const payload: Record<string, unknown> = {
    user_id: profile.id,
    employee_number: employeeNumber,
    store_code: store,
    erp_role: erpRole,
    commission_tier: Number.isFinite(tier) ? Math.max(0, Math.min(100, tier)) : 0,
    erp_active: body.erp_active !== false,
    updated_at: new Date().toISOString(),
  };
  if (pin) payload.pin_hash = hashPin(pin);

  const { data: existing } = await supabaseAdmin
    .from("erp_user_credentials")
    .select("id")
    .eq("user_id", profile.id)
    .maybeSingle();

  const { error } = existing
    ? await supabaseAdmin.from("erp_user_credentials").update(payload).eq("id", existing.id)
    : await supabaseAdmin.from("erp_user_credentials").insert(payload);

  if (error) {
    const duplicate = error.code === "23505";
    return NextResponse.json(
      { error: duplicate ? "That employee number is already assigned." : error.message },
      { status: duplicate ? 409 : 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    credential: {
      employee_number: employeeNumber,
      store_code: store,
      erp_role: erpRole,
      commission_tier: payload.commission_tier,
      erp_active: payload.erp_active,
      hasPin: Boolean(pin) || Boolean(existing),
    },
  });
}
