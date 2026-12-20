import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";

export const dynamic = "force-dynamic";

/** Returns the signed-in staff member's role, access level and permissions. */
export async function GET(request: Request) {
  const auth = await requireStaff(request);
  if ("response" in auth) return auth.response;

  return NextResponse.json(
    {
      userId: auth.session.userId,
      role: auth.session.role,
      accessLevel: auth.session.accessLevel,
      permissions: auth.session.permissions,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
