import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase-admin";
import { profileNeedsOnboarding } from "./profile-requirements";

/**
 * Server-side half of the "finish your account" gate.
 *
 * The client redirect is only a courtesy — a customer can call these APIs
 * directly — so every route that spends money on a customer's behalf asks this
 * first. Guests (no signed-in user) are unaffected: they never had a profile.
 *
 *   const blocked = await incompleteProfileResponse(user.id);
 *   if (blocked) return blocked;
 */
export async function incompleteProfileResponse(userId: string): Promise<NextResponse | null> {
  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("full_name, phone_number, birthday, role")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: "Could not verify your account details" }, { status: 500 });
  }

  if (!profileNeedsOnboarding(data)) return null;

  return NextResponse.json(
    {
      error: "Finish your account details before checking out.",
      code: "PROFILE_INCOMPLETE",
    },
    { status: 409 }
  );
}
