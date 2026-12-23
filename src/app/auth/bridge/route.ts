import { NextRequest, NextResponse } from "next/server";
import { getAuth } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { safeNextPath } from "@/lib/redirect";
import { developerAllowedHere, isStaffRole } from "@/lib/roles";
import { demoteStaffToCustomer, normalizeEmail } from "@/lib/staff-policy";

type GoogleSession = {
  user?: { email?: string | null; name?: string | null; image?: string | null } | null;
} | null;

export const dynamic = "force-dynamic";

/**
 * Turns a better-auth Google sign-in into the Supabase session the rest of the
 * app runs on.
 *
 * better-auth completes the Google consent screen, then sends the browser here
 * with its own session cookie. The email it verified is mirrored into Supabase
 * (created confirmed, so no email round trip is needed) and a one-time magic
 * token is handed to a page that exchanges it for a Supabase session. That keeps
 * one session system for the whole app — RLS, server guards and the staff API
 * all keep reading Supabase.
 */

function failure(req: NextRequest, message: string) {
  // The callback page already knows how to show a failed sign-in.
  return NextResponse.redirect(
    new URL(`/auth/callback?error_description=${encodeURIComponent(message)}`, req.url)
  );
}

export async function GET(req: NextRequest) {
  const next = safeNextPath(req.nextUrl.searchParams.get("next"));
  // How many times the complete page has already tried this sign-in. Supabase
  // magic tokens are single use, so a token that lost a race is retried once
  // with a freshly minted one before the customer sees an error.
  const requestedAttempt = Number(req.nextUrl.searchParams.get("retry") ?? "0");
  const attempt =
    Number.isFinite(requestedAttempt) && requestedAttempt > 0
      ? Math.min(Math.trunc(requestedAttempt), 2)
      : 0;
  // Which sign-in form the person used. The staff door only admits staff, so
  // the flag has to survive the Google round trip and the token exchange.
  const mode =
    req.nextUrl.searchParams.get("mode") === "staff" ? "staff" : "customer";

  let session: GoogleSession = null;
  try {
    const auth = await getAuth();
    session = (await auth.api.getSession({ headers: req.headers })) as GoogleSession;
  } catch (error) {
    console.error("auth/bridge: could not read the Google session", error);
    return failure(req, "Google sign-in is unavailable right now. Please try again.");
  }

  const user = session?.user;
  const email = normalizeEmail(user?.email);
  if (!user || !email) {
    return failure(req, "We could not confirm your Google sign-in. Please try again.");
  }

  // Google sign-in is customer-only. If this email already has a staff
  // profile, move it to a customer account before handing over a session.
  const { data: staffProfile } = await supabaseAdmin
    .from("profiles")
    .select("id, role")
    .ilike("email", email)
    .maybeSingle();
  if (staffProfile?.role === "developer" && !developerAllowedHere()) {
    return failure(req, "The developer account does not work on production. Use the admin account.");
  }

  if (staffProfile && isStaffRole(staffProfile.role)) {
    try {
      await demoteStaffToCustomer(supabaseAdmin, staffProfile);
    } catch (error) {
      console.error("auth/bridge: could not move Google staff account to customer", error);
      return failure(req, "We could not finish signing you in. Please try again.");
    }
  }

  const userMetadata = {
    full_name: user.name || undefined,
    name: user.name || undefined,
    avatar_url: user.image || undefined,
    picture: user.image || undefined,
  };

  let link = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) {
    // A first-time Google user has no Supabase account yet. Create it confirmed:
    // Google already verified the address, so an email round trip would only add
    // a step to the signup.
    const created = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: userMetadata,
    });
    if (created.error && !/already/i.test(created.error.message)) {
      console.error("auth/bridge: could not create the Supabase user", created.error);
      return failure(req, "We could not finish creating your account. Please try again.");
    }
    link = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email });
  }

  const tokenHash = link.data?.properties?.hashed_token;
  if (!tokenHash) {
    console.error("auth/bridge: no sign-in token for", email);
    return failure(req, "We could not finish signing you in. Please try again.");
  }

  const complete = new URL("/auth/bridge/complete", req.url);
  complete.searchParams.set("token_hash", tokenHash);
  complete.searchParams.set("next", next);
  complete.searchParams.set("attempt", String(attempt));
  complete.searchParams.set("mode", mode);
  return NextResponse.redirect(complete);
}
