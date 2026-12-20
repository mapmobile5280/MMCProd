import { createClient } from "@supabase/supabase-js";
import { requireStaff } from "@/lib/api-auth";
import { isCreatableStaffRole, ROLE_SENIORITY } from "@/lib/roles";
import { normalizeAccessLevel } from "@/lib/rbac";
import { isAllowedStaffEmail, normalizeEmail } from "@/lib/staff-policy";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  // Only a user whose role and access level grant `staff.create` may open
  // new staff accounts.
  const auth = await requireStaff(req, { permission: "staff.create" });
  if ("response" in auth) return auth.response;

  try {
    const { email, full_name, role, map_id, password, dob, age, address, phone, access_level } = await req.json();

    // Only the staff types offered in the creation form are allowed here.
    if (!isCreatableStaffRole(role)) {
      return NextResponse.json({ error: "Unknown staff role" }, { status: 400 });
    }

    // A creator cannot create a role above their own unless they are a
    // full-access system admin.
    const actorIsSystemAdmin = auth.session.permissions.includes("system.admin");
    if (
      !actorIsSystemAdmin &&
      (ROLE_SENIORITY[role] ?? 0) > (ROLE_SENIORITY[auth.session.role] ?? 0)
    ) {
      return NextResponse.json(
        { error: "You cannot create a staff type above your own role." },
        { status: 403 }
      );
    }

    const accessLevel = normalizeAccessLevel(access_level ?? 1);
    if (Number(access_level ?? 1) !== accessLevel) {
      return NextResponse.json({ error: "Access level must be 1, 2 or 3." }, { status: 400 });
    }

    // Staff accounts use approved work email addresses. Google accounts stay
    // customer accounts and must not receive a staff role.
    const staffEmail = normalizeEmail(email);
    if (!isAllowedStaffEmail(staffEmail)) {
      return NextResponse.json(
        {
          error:
            "Staff accounts must use a @mapmobileco.com work email, admin@mapmobile.admin, or dev@mapmobile.dev.",
        },
        { status: 400 }
      );
    }

    // Generate a unique 4-digit access code
    const access_code = Math.floor(1000 + Math.random() * 9000).toString();

    // Initialize Supabase Admin Client
    const supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );

    // Create the user in Auth
    const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email: staffEmail,
      password,
      email_confirm: true,
      user_metadata: {
        full_name,
        role,
        access_level: accessLevel,
        map_id,
        dob,
        age,
        address,
        phone,
        access_code
      }
    });

    if (authError) {
      return NextResponse.json({ error: authError.message }, { status: 400 });
    }

    if (!authUser.user) {
      return NextResponse.json({ error: "User creation failed" }, { status: 500 });
    }

    // The signup trigger creates a temporary customer row for every new Auth
    // user. Staff and customers are separate, so remove that row and insert a
    // staff profile. A customer account is never promoted to a staff role.
    const { error: removeError } = await supabaseAdmin
      .from("profiles")
      .delete()
      .eq("id", authUser.user.id);

    if (removeError) {
      await supabaseAdmin.auth.admin.deleteUser(authUser.user.id);
      return NextResponse.json({ error: `Profile cleanup failed: ${removeError.message}` }, { status: 500 });
    }

    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .insert({
        id: authUser.user.id,
        email: staffEmail,
        full_name,
        role,
        access_level: accessLevel,
        map_id,
        access_code,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      });

    if (profileError) {
      // If profile creation fails, delete the auth user to maintain consistency.
      await supabaseAdmin.auth.admin.deleteUser(authUser.user.id);
      return NextResponse.json({ error: `Profile creation failed: ${profileError.message}` }, { status: 500 });
    }

    // No better-auth mirror: staff sign in with Supabase, and better-auth's own
    // tables live in D1 now — a row written to the old Postgres table would only
    // fail at random with the pool a Worker cannot keep.
    return NextResponse.json({ success: true, user: authUser.user });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
