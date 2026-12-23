import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { hasAllPermissions, type AccessLevel, type Permission } from "@/lib/rbac";
import { loadStaffAccess } from "@/lib/rbac-server";
import { developerAllowedHere } from "@/lib/roles";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/** Legacy operator roles; new routes should pass `permission` instead. */
export const OPERATOR_ROLES = ["admin", "admin_operations", "manager", "supervisor", "operations", "developer"] as const;

/**
 * Legacy constants kept for callers that still import them. Access is now
 * decided by permissions in `role_permissions`, not by these lists.
 */
export const IN_STORE_OPERATOR_ROLES = ["admin", "admin_operations", "manager", "supervisor", "operations", "salesperson", "developer"] as const;

export type Operator = {
  id: string;
  email: string | null;
  role: string;
  accessLevel: AccessLevel;
  permissions: string[];
};

export type OperatorCheck =
  | { ok: true; operator: Operator }
  | { ok: false; response: NextResponse };

export interface OperatorOptions {
  permission?: Permission | Permission[];
  roles?: readonly string[];
}

/**
 * Every operator route is gated here. The caller's role, access level and
 * permissions are loaded from the RBAC tables, then the route's required
 * permission is checked. Customers and staff without that permission get 403,
 * not a redirect, because these are JSON endpoints.
 */
export async function requireOperator(
  request: Request,
  options: OperatorOptions = {}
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

  const { access, error: accessError } = await loadStaffAccess(data.user.id, supabase);
  if (accessError) {
    return { ok: false, response: NextResponse.json({ error: "Could not verify staff role" }, { status: 500 }) };
  }

  if (!access) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: options.permission ? "This action needs a higher staff role" : "Admin or manager access required" },
        { status: 403 }
      ),
    };
  }

  if (access.role === "developer" && !developerAllowedHere()) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "The developer account does not work on production" },
        { status: 403 }
      ),
    };
  }

  if (options.roles && !options.roles.includes(access.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "This action needs a higher staff role" },
        { status: 403 }
      ),
    };
  }

  const required = options.permission
    ? Array.isArray(options.permission)
      ? options.permission
      : [options.permission]
    : [];

  if (required.length > 0 && !hasAllPermissions(access.permissions, required)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "This action needs a higher staff role" },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true,
    operator: {
      id: data.user.id,
      email: data.user.email || null,
      role: access.role,
      accessLevel: access.accessLevel,
      permissions: access.permissions,
    },
  };
}
