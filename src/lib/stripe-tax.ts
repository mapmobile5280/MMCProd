import { stripe } from "@/lib/stripe";

/** Colorado retail delivery fee for the July 2026–June 2027 period. */
export const CO_RETAIL_DELIVERY_FEE = 0.31;

/** Stripe's general tangible-goods tax code, used for parts and install packages. */
const TAX_CODE_GOODS = "txcd_99999999";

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
  amount: number;
  quantity: number;
  reference: string;
};

type TaxResult = {
  taxAmount: number;
  salesTax: number;
  retailDeliveryFee: number;
  total: number;
  calculationId: string;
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
 * mirrors the Stripe account's Colorado registrations instead of guessing a
 * local rate.
 */
export async function calculateOrderTax(input: {
  lines: TaxLine[];
  shipping?: number;
  address?: TaxAddress | null;
}): Promise<{ ok: true; tax: TaxResult } | { ok: false; error: string }> {
  if (!stripe) return { ok: false, error: "Stripe is not configured." };

  const address = normalizedAddress(input.address);
  if (!address) {
    return { ok: false, error: "A complete delivery address is required to calculate tax." };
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
      },
    };
  }

  try {
    const calculation = await stripe.tax.calculations.create({
      currency: "usd",
      line_items: lines.map((line) => ({
        amount: Math.round(line.amount * 100),
        quantity: Math.max(1, Math.floor(line.quantity || 1)),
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

    const salesTax = round2(Number(calculation.tax_amount_exclusive || 0) / 100);
    const retailDeliveryFee =
      address.state === "CO" && lines.length > 0 ? CO_RETAIL_DELIVERY_FEE : 0;
    const taxAmount = round2(salesTax + retailDeliveryFee);

    return {
      ok: true,
      tax: {
        taxAmount,
        salesTax,
        retailDeliveryFee,
        total: round2(Number(calculation.amount_total || 0) / 100 + retailDeliveryFee),
        calculationId: calculation.id ?? "",
      },
    };
  } catch (error) {
    console.error("Stripe tax calculation failed:", error);
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "Could not calculate tax for this address.",
    };
  }
}
