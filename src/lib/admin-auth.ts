import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export const OPERATOR_ROLES = ["admin", "manager"] as const;

export type Operator = { id: string; email: string | null; role: string };

export type OperatorCheck =
  | { ok: true; operator: Operator }
  | { ok: false; response: NextResponse };

/**
 * Every operator route is gated here: a valid session whose profile role is
 * admin or manager. Technicians and customers get 403, not a redirect, because
 * these are JSON endpoints.
 */
export async function requireOperator(request: Request): Promise<OperatorCheck> {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Sign in with an admin account" }, { status: 401 }),
    };
  }

  const token = header.slice(7).trim();
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) {
    return { ok: false, response: NextResponse.json({ error: "Invalid session" }, { status: 401 }) };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .maybeSingle();

  const role = profile?.role || "";
  if (!(OPERATOR_ROLES as readonly string[]).includes(role)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Admin or manager access required" }, { status: 403 }),
    };
  }

  return { ok: true, operator: { id: data.user.id, email: data.user.email || null, role } };
}
