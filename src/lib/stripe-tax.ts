import { stripe } from "@/lib/stripe";

/** Colorado retail delivery fee for the July 2026–June 2027 period. */
export const CO_RETAIL_DELIVERY_FEE = 0.31;

/** Stripe's general tangible-goods tax code, used for parts and install packages. */
const TAX_CODE_GOODS = "txcd_99999999";

/** Denver's combined rate: state 2.90 + RTD 1.00 + CD 0.10 + Denver 4.81. */
const DEFAULT_FALLBACK_RATE_PERCENT = 8.81;

/**
 * Sales tax charged while the Stripe account has no tax registration.
 *
 * Stripe Tax only returns tax for a state the account is registered in, so an
 * unregistered account charges $0.00 sales tax on every order. Until the real
 * registration exists, this rate is charged instead, and it stops being used
 * as soon as Stripe returns tax of its own.
 *
 *   CO_TAX_FALLBACK_RATE_PERCENT=8.81   the rate in percent
 *   CO_TAX_FALLBACK_RATE_PERCENT=0      turn the fallback off
 *   TAX_FALLBACK_STATES=CO              states the fallback covers (comma list)
 */
export const FALLBACK_TAX_RATE_PERCENT = (() => {
  const raw = Number(process.env.CO_TAX_FALLBACK_RATE_PERCENT);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 30) return raw;
  return DEFAULT_FALLBACK_RATE_PERCENT;
})();

const FALLBACK_STATES = new Set(
  (process.env.TAX_FALLBACK_STATES || "CO")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean)
);

export type TaxAddress = {
  street?: string | null;
  line1?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
  postal_code?: string | null;
  country?: string | null;
};

export type TaxLine = {
  /** The line total: the unit price already multiplied by the quantity. */
  amount: number;
  quantity: number;
  reference: string;
};

export type TaxSource = "stripe" | "fallback";

type TaxResult = {
  taxAmount: number;
  salesTax: number;
  retailDeliveryFee: number;
  total: number;
  calculationId: string;
  /** Who priced the tax: Stripe's registrations, or the fallback rate. */
  source: TaxSource;
  /** The sales tax rate used, in percent. */
  ratePercent: number;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

function normalizedAddress(address?: TaxAddress | null) {
  if (!address) return null;
  const line1 = (address.line1 || address.street || "").trim();
  const city = (address.city || "").trim();
  const state = (address.state || "").trim().toUpperCase();
  const postalCode = (address.postal_code || address.zip_code || "").trim();
  if (!line1 || !city || state.length !== 2 || !postalCode) return null;
  return { line1, city, state, postal_code: postalCode, country: "US" as const };
}

/**
 * Ask Stripe Tax for the real destination tax on an order. Stripe only returns
 * tax for jurisdictions where the account has an active registration, so this
 * mirrors the Stripe account's registrations instead of guessing a local rate,
 * and falls back to the shop's own rate while no registration exists.
 */
export async function calculateOrderTax(input: {
  lines: TaxLine[];
  shipping?: number;
  address?: TaxAddress | null;
}): Promise<{ ok: true; tax: TaxResult } | { ok: false; error: string }> {
  if (!stripe) return { ok: false, error: "Card payments are not available right now. Please contact us." };

  const address = normalizedAddress(input.address);
  if (!address) {
    return { ok: false, error: "Add the street, city, state and ZIP so we can work out the tax." };
  }

  const lines = input.lines.filter((line) => line.amount > 0);
  const shipping = round2(Math.max(0, Number(input.shipping) || 0));

  if (lines.length === 0 && shipping === 0) {
    return {
      ok: true,
      tax: {
        taxAmount: 0,
        salesTax: 0,
        retailDeliveryFee: 0,
        total: 0,
        calculationId: "",
        source: "stripe",
        ratePercent: 0,
      },
    };
  }

  try {
    const calculation = await stripe.tax.calculations.create({
      currency: "usd",
      line_items: lines.map((line) => ({
        // `amount` is already the line total, so quantity stays 1 here: passing
        // the quantity again taxed a 2-item line four times over.
        amount: Math.round(line.amount * 100),
        quantity: 1,
        reference: line.reference,
        tax_behavior: "exclusive" as const,
        tax_code: TAX_CODE_GOODS,
      })),
      ...(shipping > 0 ? { shipping_cost: { amount: Math.round(shipping * 100) } } : {}),
      customer_details: {
        address,
        address_source: "shipping" as const,
      },
      expand: ["line_items.data.tax_breakdown"],
    });

    const calculatedSalesTax = round2(Number(calculation.tax_amount_exclusive || 0) / 100);
    const taxableBase = round2(lines.reduce((sum, line) => sum + line.amount, 0) + shipping);

    // Stripe answers 0 for two very different reasons: no registration in this
    // state ("not_collecting"), or a line that is not taxable at all. The shop's
    // own rate may only stand in for the first one, otherwise a non-taxable line
    // would be taxed.
    const reasons = (calculation.line_items?.data || []).flatMap((item) => {
      const line = item as {
        taxability_reason?: string | null;
        tax_breakdown?: Array<{ taxability_reason?: string | null }> | null;
      };
      const breakdownReasons = (line.tax_breakdown || [])
        .map((entry) => entry?.taxability_reason)
        .filter((reason): reason is string => Boolean(reason));
      if (breakdownReasons.length > 0) return breakdownReasons;
      return line.taxability_reason ? [line.taxability_reason] : [];
    });
    // Stripe reports "not_collecting" for a jurisdiction where the account has
    // no registration. A jurisdiction that does not levy the tax reports
    // "not_subject_to_tax". Both are normal on an unregistered sale; the
    // fallback rate covers the first one so those sales are not left untaxed.
    const noRegistration =
      reasons.length > 0 &&
      reasons.every(
        (reason) => reason === "not_collecting" || reason === "not_subject_to_tax"
      ) &&
      reasons.some((reason) => reason === "not_collecting");

    const useFallback =
      calculatedSalesTax === 0 &&
      noRegistration &&
      FALLBACK_TAX_RATE_PERCENT > 0 &&
      FALLBACK_STATES.has(address.state);

    const salesTax = useFallback
      ? round2((taxableBase * FALLBACK_TAX_RATE_PERCENT) / 100)
      : calculatedSalesTax;

    if (useFallback) {
      console.info("Sales tax from the fallback rate", {
        state: address.state,
        ratePercent: FALLBACK_TAX_RATE_PERCENT,
        taxableBase,
        salesTax,
      });
    }

    // Colorado's retail delivery fee applies to tangible goods, not to
    // installation labor. Service lines carry a `service-` reference.
    const hasRetailGoods = lines.some((line) => !String(line.reference || "").startsWith("service-"));
    const retailDeliveryFee =
      address.state === "CO" && hasRetailGoods ? CO_RETAIL_DELIVERY_FEE : 0;
    const taxAmount = round2(salesTax + retailDeliveryFee);

    return {
      ok: true,
      tax: {
        taxAmount,
        salesTax,
        retailDeliveryFee,
        total: round2(
          Number(calculation.amount_total || 0) / 100 +
            (useFallback ? salesTax : 0) +
            retailDeliveryFee
        ),
        calculationId: calculation.id ?? "",
        source: useFallback ? "fallback" : "stripe",
        // Stripe does not report a single rate, so the rate is known only for
        // the fallback.
        ratePercent: useFallback ? FALLBACK_TAX_RATE_PERCENT : 0,
      },
    };
  } catch (error) {
    // Stripe's own message is written for developers, so it is logged here and
    // the customer gets a plain sentence they can act on.
    console.error("Stripe tax calculation failed:", error);
    return {
      ok: false,
      error:
        "We could not work out the tax for that address. Check the street, city, state and ZIP, then try again.",
    };
  }
}
