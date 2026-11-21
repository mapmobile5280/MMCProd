import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import {
  BIRTHDAY_PROMO_PERCENT,
  birthdayWindow,
  buildBirthdayCode,
} from "@/lib/promo";
import { isEmailConfigured, sendEmail } from "@/lib/email";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

type ProfileRow = {
  id: string;
  full_name: string | null;
  birthday: string | null;
  preferences: Record<string, unknown> | null;
};

export type BirthdayGiftResult = {
  scanned: number;
  issued: number;
  skippedUnauthorized: number;
  skippedAlreadyIssued: number;
  skippedOutsideWindow: number;
  emailed: number;
  errors: string[];
};

function giftEmailHtml(name: string | null, code: string, expiresAt: Date): string {
  const firstName = (name || "there").split(" ")[0];
  return `
  <div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
    <h1 style="font-size:22px;margin:0 0 8px">Happy birthday month, ${firstName}!</h1>
    <p style="font-size:15px;line-height:1.6;margin:0 0 16px">
      Here's 10% off the products in your next order. It's yours to use once, on
      the product subtotal — installation, shipping and tax are not discounted.
    </p>
    <p style="font-size:26px;font-weight:800;letter-spacing:2px;background:#f1f5f9;border-radius:12px;padding:16px;text-align:center;margin:0 0 16px">${code}</p>
    <p style="font-size:13px;color:#475569;margin:0 0 8px">
      Valid until ${expiresAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.
      Enter it in the cart before you pay.
    </p>
    <p style="font-size:13px;color:#475569;margin:0">— MAPmobile</p>
  </div>`;
}

/**
 * Run monthly. A profile is eligible when it has a birthday and has opted in to
 * the birthday gift. The code opens two months before the birthday and is valid
 * for six months from that point, one per profile per birthday year — the unique
 * index on (customer_id, birthday_year) is the real guard, this loop just avoids
 * duplicating the work.
 */
export async function runBirthdayGifts(now: Date = new Date()): Promise<BirthdayGiftResult> {
  const result: BirthdayGiftResult = {
    scanned: 0,
    issued: 0,
    skippedUnauthorized: 0,
    skippedAlreadyIssued: 0,
    skippedOutsideWindow: 0,
    emailed: 0,
    errors: [],
  };

  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id, full_name, birthday, preferences")
    .not("birthday", "is", null);

  if (error) throw new Error(error.message);

  for (const profile of (profiles || []) as ProfileRow[]) {
    result.scanned += 1;

    if (profile.preferences?.birthday_gift_opt_in !== true) {
      result.skippedUnauthorized += 1;
      continue;
    }

    const window = birthdayWindow(profile.birthday || "", now);
    if (!window) {
      result.skippedOutsideWindow += 1;
      continue;
    }

    const { data: existing } = await supabase
      .from("promo_codes")
      .select("id")
      .eq("source", "birthday")
      .eq("customer_id", profile.id)
      .eq("birthday_year", window.year)
      .maybeSingle();

    if (existing) {
      result.skippedAlreadyIssued += 1;
      continue;
    }

    const { data: authUser } = await supabase.auth.admin.getUserById(profile.id);
    const email = authUser?.user?.email || null;

    if (!email) {
      result.errors.push(`${profile.id}: no email on the account`);
      continue;
    }

    const code = buildBirthdayCode(window.year, randomBytes(4).toString("hex"));

    const { error: insertError } = await supabase.from("promo_codes").insert({
      code,
      kind: "percent",
      value: BIRTHDAY_PROMO_PERCENT,
      min_subtotal: 0,
      starts_at: window.start.toISOString(),
      ends_at: window.end.toISOString(),
      max_redemptions: 1,
      per_customer_limit: 1,
      active: true,
      customer_id: profile.id,
      email,
      source: "birthday",
      birthday_year: window.year,
      note: "Birthday gift — 10% off products, once",
    });

    if (insertError) {
      // 23505 means another run won the race; that is the intended outcome.
      if (insertError.code !== "23505") {
        result.errors.push(`${profile.id}: ${insertError.message}`);
      }
      result.skippedAlreadyIssued += 1;
      continue;
    }

    result.issued += 1;

    if (!isEmailConfigured()) continue;

    try {
      await sendEmail({
        to: email,
        subject: `A birthday gift from MAPmobile: ${code}`,
        html: giftEmailHtml(profile.full_name, code, window.end),
      });
      result.emailed += 1;
    } catch (sendError) {
      result.errors.push(
        `${profile.id}: email failed (${sendError instanceof Error ? sendError.message : "unknown"})`
      );
    }
  }

  return result;
}
