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
