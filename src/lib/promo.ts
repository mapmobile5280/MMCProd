import type { SupabaseClient } from "@supabase/supabase-js";
import { isStoredValueSource } from "@/lib/store-credit";

/**
 * Promo codes apply to the product subtotal only. Shipping, sales tax, the
 * retail delivery fee and the arrival convenience fee are never discounted, so
 * the discount cannot eat into money the business has to remit or pay out.
 */

export const BIRTHDAY_PROMO_PERCENT = 10;
export const BIRTHDAY_PROMO_VALID_MONTHS = 6;
export const BIRTHDAY_PROMO_LEAD_MONTHS = 2;

export type PromoKind = "percent" | "fixed";

export type PromoCode = {
  id: string;
  code: string;
  kind: PromoKind;
  value: number;
  min_subtotal: number;
  starts_at: string;
  ends_at: string | null;
  max_redemptions: number | null;
  per_customer_limit: number;
  active: boolean;
  customer_id: string | null;
  email: string | null;
  source: string;
  remaining_balance?: number;
  credit_id?: string;
};

export type PromoCheck = {
  userId?: string | null;
  email?: string | null;
  productSubtotal: number;
  now?: Date;
};

export type PromoResult =
  | { ok: true; promo: PromoCode; discount: number }
  | { ok: false; error: string };

export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/** Codes are stored upper-case without spaces; customers type them freely. */
export function normalizePromoCode(raw: string | null | undefined): string {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "");
}

export function computePromoDiscount(
  promo: Pick<PromoCode, "kind" | "value">,
  productSubtotal: number
): number {
  const base = Math.max(0, round2(Number(productSubtotal) || 0));
  const value = Number(promo.value) || 0;
  const raw = promo.kind === "percent" ? (base * value) / 100 : value;
  return round2(Math.min(base, Math.max(0, raw)));
}

type PromoWindow = Pick<PromoCode, "active" | "starts_at" | "ends_at">;
type PromoLimits = Pick<PromoCode, "min_subtotal" | "max_redemptions" | "per_customer_limit">;
type PromoScope = Pick<PromoCode, "customer_id" | "email">;

export function promoRefusalReason(
  promo: PromoWindow & PromoLimits & PromoScope,
  context: {
    now: Date;
    productSubtotal: number;
    customerRedemptions?: number;
    totalRedemptions?: number;
    userId?: string | null;
    email?: string | null;
  }
): string | null {
  const { now, productSubtotal } = context;

  if (!promo.active) return "This promo code is no longer active.";

  const startsAt = new Date(promo.starts_at);
  if (!Number.isNaN(startsAt.getTime()) && now < startsAt) {
    return "This promo code isn't active yet.";
  }

  if (promo.ends_at) {
    const endsAt = new Date(promo.ends_at);
    if (!Number.isNaN(endsAt.getTime()) && now > endsAt) {
      return "This promo code has expired.";
    }
  }

  if (Number(promo.min_subtotal) > 0 && round2(productSubtotal) < Number(promo.min_subtotal)) {
    return `This code needs a product subtotal of at least $${Number(promo.min_subtotal).toFixed(2)}.`;
  }

  if (promo.max_redemptions != null && (context.totalRedemptions ?? 0) >= promo.max_redemptions) {
    return "This promo code has been fully redeemed.";
  }

  if ((context.customerRedemptions ?? 0) >= promo.per_customer_limit) {
    return "You've already used this promo code.";
  }

  // Personal codes (birthday gifts) belong to one account and one inbox. A guest
  // checkout must type the address the code was sent to.
  if (promo.customer_id) {
    if (!context.userId || context.userId !== promo.customer_id) {
      return "This promo code is linked to a different account.";
    }
  }

  if (promo.email) {
    const allowed = promo.email.trim().toLowerCase();
    const given = (context.email || "").trim().toLowerCase();
    if (!given || given !== allowed) {
      return "This promo code was issued to a different email address.";
    }
  }

  return null;
}

type PromoClient = Pick<SupabaseClient, "from">;

/**
 * Look up and check a code. The subtotal passed here must already be a
 * server-computed product subtotal wherever money is actually charged.
 */
export async function resolvePromo(
  supabase: PromoClient,
  rawCode: string | null | undefined,
  context: PromoCheck
): Promise<PromoResult> {
  const code = normalizePromoCode(rawCode);
  if (!code) return { ok: false, error: "Enter a promo code." };

  const { data, error } = await supabase
    .from("promo_codes")
    .select(
      "id, code, kind, value, min_subtotal, starts_at, ends_at, max_redemptions, per_customer_limit, active, customer_id, email, source"
    )
    .eq("code", code)
    .maybeSingle();

  if (error) {
    console.error("promo lookup failed:", error);
    return { ok: false, error: "Could not check that promo code. Please try again." };
  }

  if (!data) return { ok: false, error: "That promo code isn't valid." };

  const promo = {
    ...(data as PromoCode),
    value: Number(data.value),
    min_subtotal: Number(data.min_subtotal),
  };

  // Store credit, gift cards and service credits have a real balance. They can
  // be used in parts until the balance reaches zero.
  if (isStoredValueSource(promo.source)) {
    const { data: credit, error: creditError } = await supabase
      .from("store_credits")
      .select("id, remaining_balance, status, expires_at")
      .eq("promo_id", promo.id)
      .maybeSingle();

    if (creditError && creditError.code !== "42P01") {
      console.error("store credit lookup failed:", creditError);
    }

    if (credit) {
      const now = context.now || new Date();
      if (!promo.active) return { ok: false, error: "This credit code is no longer active." };
      const expiresAt = credit.expires_at ? new Date(String(credit.expires_at)) : null;
      if (expiresAt && !Number.isNaN(expiresAt.getTime()) && now > expiresAt) {
        return { ok: false, error: "This credit code has expired." };
      }
      const balance = round2(Number(credit.remaining_balance) || 0);
      if (credit.status !== "active" || balance <= 0.004) {
        return { ok: false, error: "This credit code has no balance left." };
      }
      if (Number(promo.min_subtotal) > 0 && round2(context.productSubtotal) < Number(promo.min_subtotal)) {
        return {
          ok: false,
          error: `This code needs a product subtotal of at least $${Number(promo.min_subtotal).toFixed(2)}.`,
        };
      }
      if (promo.customer_id && (!context.userId || context.userId !== promo.customer_id)) {
        return { ok: false, error: "This credit code is linked to a different account." };
      }
      if (promo.email) {
        const allowed = promo.email.trim().toLowerCase();
        const given = (context.email || "").trim().toLowerCase();
        if (!given || given !== allowed) {
          return { ok: false, error: "This credit code was issued to a different email address." };
        }
      }
      const usable = round2(Math.min(balance, Math.max(0, context.productSubtotal)));
      if (!(usable > 0)) return { ok: false, error: "This credit code has no balance to use here." };
      return {
        ok: true,
        promo: {
          ...promo,
          kind: "fixed",
          value: balance,
          max_redemptions: null,
          per_customer_limit: 9999,
          remaining_balance: balance,
          credit_id: String(credit.id),
        },
        discount: usable,
      };
    }
  }

  // Completed redemptions and unexpired in-flight reservations both count, so a
  // second checkout started while the first is still paying cannot reuse the
  // code. Abandoned checkouts stop counting when their reservation expires.
  const countedNow = new Date().toISOString();
  const activeRedemptions = `status.eq.completed,and(status.eq.pending,expires_at.gt.${countedNow})`;

  const [totalRes, mineRes] = await Promise.all([
    supabase
      .from("promo_redemptions")
      .select("id", { count: "exact", head: true })
      .eq("promo_id", promo.id)
      .or(activeRedemptions),
    context.userId || context.email
      ? supabase
          .from("promo_redemptions")
          .select("id", { count: "exact", head: true })
          .eq("promo_id", promo.id)
          .or(activeRedemptions)
          .or(
            [
              context.userId ? `user_id.eq.${context.userId}` : null,
              context.email ? `email.ilike.${context.email.trim()}` : null,
            ]
              .filter(Boolean)
              .join(",")
          )
      : Promise.resolve({ count: 0, error: null }),
  ]);

  const refusal = promoRefusalReason(promo, {
    now: context.now || new Date(),
    productSubtotal: context.productSubtotal,
    totalRedemptions: totalRes.count ?? 0,
    customerRedemptions: mineRes.count ?? 0,
    userId: context.userId,
    email: context.email,
  });

  if (refusal) return { ok: false, error: refusal };

  return {
    ok: true,
    promo,
    discount: computePromoDiscount(promo, context.productSubtotal),
  };
}

/**
 * Record the code a booking was created with. Called once the payment has
 * actually succeeded, so an abandoned checkout never burns a code. The unique
 * index on booking_id makes a retried confirmation harmless.
 */
export async function redeemBookingPromo(
  supabase: PromoClient,
  bookingId: string
): Promise<number | null> {
  const { data: booking, error } = await supabase
    .from("bookings")
    .select("id, user_id, customer_email, metadata")
    .eq("id", bookingId)
    .maybeSingle();

  if (error || !booking) return null;

  const metadata = (booking.metadata || {}) as Record<string, unknown>;
  const promoId = typeof metadata.promo_id === "string" ? metadata.promo_id : null;
  if (!promoId) return null;

  const discount = round2(Number(metadata.promo_discount || 0));

  // The checkout already reserved this booking's code; promote it. If there is
  // no reservation (older bookings, manual entry) insert a completed row, which
  // the unique booking index keeps idempotent.
  const { data: updated, error: updateError } = await supabase
    .from("promo_redemptions")
    .update({ status: "completed", discount_amount: discount, expires_at: null })
    .eq("booking_id", bookingId)
    .eq("promo_id", promoId)
    .select("id");

  if (updateError) {
    console.error("promo reservation update failed:", updateError);
    return null;
  }

  if (updated && updated.length > 0) return discount;

  const { error: insertError } = await supabase.from("promo_redemptions").insert({
    promo_id: promoId,
    booking_id: bookingId,
    user_id: booking.user_id || null,
    email: booking.customer_email || null,
    discount_amount: discount,
    status: "completed",
  });

  if (insertError && insertError.code !== "23505") {
    console.error("promo redemption insert failed:", insertError);
    return null;
  }

  return discount;
}

/**
 * Reserve a code while its checkout is in flight. Expiry matches the booking's
 * 30-minute hold, so an abandoned cart frees the code instead of burning it.
 */
export async function reserveBookingPromo(
  supabase: PromoClient,
  input: {
    promoId: string;
    bookingId: string;
    userId?: string | null;
    email?: string | null;
    discount: number;
    expiresAt: string;
  }
): Promise<boolean> {
  const { error } = await supabase.from("promo_redemptions").insert({
    promo_id: input.promoId,
    booking_id: input.bookingId,
    user_id: input.userId || null,
    email: input.email || null,
    discount_amount: round2(input.discount),
    status: "pending",
    expires_at: input.expiresAt,
  });

  if (error && error.code !== "23505") {
    console.error("promo reservation insert failed:", error);
    return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Birthday gift
// ---------------------------------------------------------------------------

export type BirthdayWindow = { year: number; start: Date; end: Date };

function addMonths(date: Date, months: number): Date {
  const target = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, 12, 0, 0, 0)
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return target;
}

/**
 * The gift opens two months before the birthday and stays valid for six months
 * from that opening, so it covers the birthday itself and the following weeks.
 */
export function birthdayWindow(birthday: string, now: Date = new Date()): BirthdayWindow | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthday || "");
  if (!match) return null;

  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!month || !day) return null;

  for (const year of [now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
    const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
    const start = addMonths(date, -BIRTHDAY_PROMO_LEAD_MONTHS);
    const end = addMonths(date, BIRTHDAY_PROMO_VALID_MONTHS - BIRTHDAY_PROMO_LEAD_MONTHS);
    if (now >= start && now < end) return { year, start, end };
  }

  return null;
}

export function buildBirthdayCode(year: number, random: string): string {
  return `BDAY-${year}-${random.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6)}`;
}
