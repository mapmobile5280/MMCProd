import { createClient } from "@supabase/supabase-js";
import { requireStaff } from "@/lib/api-auth";
import { isStaffRole } from "@/lib/roles";
import { isAllowedStaffEmail, normalizeEmail } from "@/lib/staff-policy";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  // HR and managers run onboarding alongside the owner; nobody else creates
  // staff accounts.
  const auth = await requireStaff(req, { roles: ["admin", "manager", "hr"] });
  if ("response" in auth) return auth.response;

  try {
    const { email, full_name, role, map_id, password, dob, age, address, phone } = await req.json();

    // Only the roles the app knows about can be created; anything else would
    // produce an account that lands nowhere.
    if (!isStaffRole(role)) {
      return NextResponse.json({ error: "Unknown staff role" }, { status: 400 });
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

    // The signup trigger now always creates a customer profile first, so this
    // upsert promotes that row to the staff role instead of colliding with it.
    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .upsert({
        id: authUser.user.id,
        email: staffEmail,
        full_name,
        role,
        map_id,
        access_code,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }, { onConflict: "id" });

    if (profileError) {
      // If profile creation fails, we should probably delete the auth user to maintain consistency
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
