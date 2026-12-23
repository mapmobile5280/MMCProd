import type { SupabaseClient } from "@supabase/supabase-js";

export const STORED_VALUE_SOURCES = ["store_credit", "gift_card", "service_credit"] as const;

export function isStoredValueSource(source: unknown): boolean {
  return typeof source === "string" && (STORED_VALUE_SOURCES as readonly string[]).includes(source);
}

export function storeCreditCode(prefix = "CREDIT"): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
}

type LooseClient = Pick<SupabaseClient, "from">;

export type IssuedStoreCredit = {
  creditId: string | null;
  promoId: string | null;
  code: string;
  value: number;
  expiresAt: string | null;
  error?: string;
};

/**
 * Create a store credit record and its matching one-time promo code. The code
 * is what the customer types; the store_credits row is the real balance that
 * decreases as the code is used.
 */
export async function issueStoreCredit(
  supabase: LooseClient,
  input: {
    value: number;
    source?: string;
    code?: string;
    customerId?: string | null;
    email?: string | null;
    note?: string | null;
    expiresAt?: string | null;
  }
): Promise<IssuedStoreCredit> {
  const value = Math.round((Number(input.value) || 0) * 100) / 100;
  const code = String(input.code || storeCreditCode()).toUpperCase();
  const expiresAt =
    input.expiresAt ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const source = input.source || "store_credit";

  const { data: promo, error: promoError } = await supabase
    .from("promo_codes")
    .insert({
      code,
      kind: "fixed",
      value,
      min_subtotal: 0,
      ends_at: expiresAt,
      max_redemptions: 1,
      per_customer_limit: 1,
      active: true,
      customer_id: input.customerId || null,
      email: input.email || null,
      source,
      note: String(input.note || "Store credit").slice(0, 200),
    })
    .select("id, code")
    .single();

  if (promoError || !promo) {
    return {
      creditId: null,
      promoId: null,
      code,
      value,
      expiresAt,
      error: promoError?.message || "The credit code could not be issued.",
    };
  }

  const { data: credit, error: creditError } = await supabase
    .from("store_credits")
    .insert({
      promo_id: promo.id,
      code: promo.code,
      customer_id: input.customerId || null,
      email: input.email || null,
      original_amount: value,
      remaining_balance: value,
      source,
      status: "active",
      expires_at: expiresAt,
      note: String(input.note || "Store credit").slice(0, 200),
    })
    .select("id")
    .single();

  if (creditError) {
    // Older databases without the table still get a working one-use code.
    if (creditError.code === "42P01") {
      return { creditId: null, promoId: promo.id, code: promo.code, value, expiresAt };
    }
    return {
      creditId: null,
      promoId: promo.id,
      code: promo.code,
      value,
      expiresAt,
      error: creditError.message,
    };
  }

  return { creditId: credit.id, promoId: promo.id, code: promo.code, value, expiresAt };
}

/** Add money back to an existing credit record. Returns false when it cannot. */
export async function restoreStoreCredit(
  supabase: LooseClient,
  promoId: string,
  amount: number
): Promise<boolean> {
  const value = Math.round((Number(amount) || 0) * 100) / 100;
  if (!(value > 0)) return false;

  const { data: credit, error } = await supabase
    .from("store_credits")
    .select("id, remaining_balance, status, expires_at")
    .eq("promo_id", promoId)
    .maybeSingle();

  if (error || !credit) return false;
  const expires = credit.expires_at ? new Date(String(credit.expires_at)).getTime() : null;
  if (expires !== null && Number.isFinite(expires) && expires <= Date.now()) return false;

  const current = Math.round(Number(credit.remaining_balance || 0) * 100) / 100;
  const next = Math.round((current + value) * 100) / 100;
  const { data: updated, error: updateError } = await supabase
    .from("store_credits")
    .update({
      remaining_balance: next,
      status: "active",
      updated_at: new Date().toISOString(),
    })
    .eq("id", credit.id)
    .eq("remaining_balance", current)
    .select("id");

  return !updateError && Array.isArray(updated) && updated.length > 0;
}

/** Reduce a credit balance when its code is used at checkout or in store. */
export async function consumeStoreCredit(
  supabase: LooseClient,
  promoId: string,
  amount: number
): Promise<{ ok: boolean; remaining: number }> {
  const value = Math.round((Number(amount) || 0) * 100) / 100;
  if (!(value > 0)) return { ok: true, remaining: 0 };

  const { data: credit, error } = await supabase
    .from("store_credits")
    .select("id, remaining_balance")
    .eq("promo_id", promoId)
    .maybeSingle();

  if (error || !credit) {
    // No balance row on an older database: the one-use promo code already
    // prevents a second use, so treat the consumption as complete.
    if (error?.code === "42P01" || !credit) return { ok: true, remaining: 0 };
    return { ok: false, remaining: 0 };
  }

  const current = Math.round(Number(credit.remaining_balance || 0) * 100) / 100;
  if (value > current + 0.001) return { ok: false, remaining: current };
  const remaining = Math.round((current - value) * 100) / 100;

  // Only write when the balance is still what we read, so two payments cannot
  // spend the same dollars at the same time.
  const { data: updated, error: updateError } = await supabase
    .from("store_credits")
    .update({
      remaining_balance: remaining,
      status: remaining <= 0.004 ? "used" : "active",
      updated_at: new Date().toISOString(),
    })
    .eq("id", credit.id)
    .eq("remaining_balance", current)
    .select("id");

  if (updateError || !Array.isArray(updated) || updated.length === 0) {
    return { ok: false, remaining: current };
  }
  return { ok: true, remaining };
}

export async function storeCreditBalance(
  supabase: LooseClient,
  promoId: string
): Promise<number | null> {
  const { data, error } = await supabase
    .from("store_credits")
    .select("remaining_balance, status, expires_at")
    .eq("promo_id", promoId)
    .maybeSingle();
  if (error || !data || data.status !== "active") return null;
  const expires = data.expires_at ? new Date(String(data.expires_at)).getTime() : null;
  if (expires !== null && Number.isFinite(expires) && expires <= Date.now()) return null;
  return Math.round(Number(data.remaining_balance || 0) * 100) / 100;
}
