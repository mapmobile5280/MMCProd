import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/** Office roles whose default reach is the whole operator surface. */
export const OPERATOR_ROLES = ["admin", "manager"] as const;

/**
 * Roles that may run an in-store sale. A salesperson works the counter, so the
 * job console and the split-payment flow are open to them; HR and technicians
 * are not part of a sale and stay out.
 */
export const IN_STORE_OPERATOR_ROLES = [
  "admin",
  "manager",
  "executive",
  "salesperson",
] as const;

export type Operator = { id: string; email: string | null; role: string };

export type OperatorCheck =
  | { ok: true; operator: Operator }
  | { ok: false; response: NextResponse };

/**
 * Every operator route is gated here: a valid session whose profile role is in
 * the allowed list (admin and manager unless the route asks for more).
 * Technicians and customers get 403, not a redirect, because these are JSON
 * endpoints.
 */
export async function requireOperator(
  request: Request,
  options: { roles?: readonly string[] } = {}
): Promise<OperatorCheck> {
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
  const allowed = options.roles ?? OPERATOR_ROLES;
  if (!allowed.includes(role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: options.roles ? "This action needs a higher staff role" : "Admin or manager access required" },
        { status: 403 }
      ),
    };
  }

  return { ok: true, operator: { id: data.user.id, email: data.user.email || null, role } };
}
