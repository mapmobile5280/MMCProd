/**
 * Which shipping_rates row prices an order.
 *
 * A row can be scoped by state (`states`) and/or ZIP prefix (`zip_prefixes`);
 * both lists empty means "no restriction". The most specific match wins, so a
 * Denver-metro row beats a nationwide default for a Denver address while a
 * Chicago address still gets the default. Pure and shared by the API route and
 * the checkout page so both always quote the same number.
 */

export interface ShippingRateRowLike {
  id?: string | null;
  name?: string | null;
  base_fee?: number | string | null;
  per_lb_rate?: number | string | null;
  residential_surcharge?: number | string | null;
  co_retail_delivery_fee?: number | string | null;
  states?: string[] | null;
  zip_prefixes?: string[] | null;
  is_default?: boolean | null;
  priority?: number | null;
}

function cleanList(values: string[] | null | undefined): string[] {
  return (values ?? [])
    .map((value) => String(value).trim())
    .filter(Boolean);
}

export function digitsOnly(zip: string | null | undefined): string {
  return String(zip ?? '').replace(/[^0-9]/g, '');
}

export interface ShippingRateMatch {
  row: ShippingRateRowLike;
  /** 2 = matched a ZIP prefix, 1 = matched the state only, 0 = nationwide default. */
  specificity: number;
}

/** A blank/null cell waives that charge; it never invents a price. */
export function money(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface ShippingFeeInput {
  weightLbs: number;
  residential: boolean;
  state: string;
}

/**
 * What a matched row charges for one shipment. This is the only place the fee
 * formula exists, so the API and the cart cannot drift apart.
 */
export function computeShippingFee(row: ShippingRateRowLike, input: ShippingFeeInput): number {
  // Colorado's retail delivery fee is added once by the tax calculation, not
  // here. Keeping the matching fee on the shipping row would charge it twice.
  const fee =
    money(row.base_fee) +
    input.weightLbs * money(row.per_lb_rate) +
    (input.residential ? money(row.residential_surcharge) : 0);

  return roundMoney(Math.max(0, fee));
}

export interface ShippingQuote {
  row: ShippingRateRowLike;
  name: string;
  amount: number;
}

/**
 * Selects the covering row and prices the shipment. Returns null when no active
 * row covers the address — callers must refuse to price the order rather than
 * shipping it for nothing.
 */
export function quoteShippingFee(
  rows: ShippingRateRowLike[] | null | undefined,
  address: { state?: string | null; zip?: string | null },
  input: { weightLbs: number; residential: boolean }
): ShippingQuote | null {
  const match = selectShippingRate(rows, address);
  if (!match) return null;

  return {
    row: match.row,
    name: String(match.row.name ?? '').trim() || 'Standard Shipping',
    amount: computeShippingFee(match.row, {
      weightLbs: input.weightLbs,
      residential: input.residential,
      state: String(address.state ?? ''),
    }),
  };
}

export function selectShippingRate(
  rows: ShippingRateRowLike[] | null | undefined,
  address: { state?: string | null; zip?: string | null }
): ShippingRateMatch | null {
  const state = String(address.state ?? '').trim().toUpperCase();
  const zip = digitsOnly(address.zip);

  let best: ShippingRateMatch | null = null;

  for (const row of rows ?? []) {
    const states = cleanList(row.states).map((value) => value.toUpperCase());
    const prefixes = cleanList(row.zip_prefixes);

    // A scoped list only matches when it is satisfied; an empty list is open.
    if (states.length > 0 && !states.includes(state)) continue;
    if (prefixes.length > 0 && !(zip && prefixes.some((prefix) => zip.startsWith(prefix)))) continue;

    const specificity = prefixes.length > 0 ? 2 : states.length > 0 ? 1 : 0;
    const priority = Number(row.priority) || 0;

    if (
      !best ||
      specificity > best.specificity ||
      (specificity === best.specificity && priority > (Number(best.row.priority) || 0))
    ) {
      best = { row, specificity };
    }
  }

  return best;
}
