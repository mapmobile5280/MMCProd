import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getUpsRates, isUpsConfigured, type UpsRate } from '@/lib/ups';
import { quoteShippingFee, type ShippingQuote, type ShippingRateRowLike } from '@/lib/shipping-rate-match';

export const runtime = 'nodejs';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const DEFAULT_WEIGHT_LBS = 2.5;
const MAX_PACKAGE_WEIGHT_LBS = 50;

const rateCache = new Map<string, { expiresAt: number; rates: UpsRate[] }>();
const RATE_CACHE_TTL_MS = 10 * 60 * 1000;

type ItemInput = { id: string; quantity?: number };

function isUsZip(zip: string) {
  return /^\d{5}(-\d{4})?$/.test(zip);
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Quotes from the shipping_rates row that covers this address, using the same
 * fee formula the cart runs. Throws when the table itself is unreadable, and
 * returns null when no active row covers the address — the caller must refuse
 * to price the order rather than shipping it for nothing.
 */
async function tableRate(options: {
  totalWeight: number;
  residential: boolean;
  state: string;
  zip: string;
}): Promise<ShippingQuote | null> {
  const { data, error } = await supabase
    .from('shipping_rates')
    .select('name, base_fee, per_lb_rate, residential_surcharge, co_retail_delivery_fee, states, zip_prefixes, is_default, priority')
    .eq('active', true);

  if (error) throw new Error(`shipping_rates lookup failed: ${error.message}`);

  return quoteShippingFee(data as ShippingRateRowLike[] | null, { state: options.state, zip: options.zip }, {
    weightLbs: options.totalWeight,
    residential: options.residential,
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const items: ItemInput[] = Array.isArray(body.items) ? body.items : [];
    const address = body.address || {};

    const state = String(address.state || '').trim().toUpperCase();
    const zip = String(address.zip_code || address.zip || '').trim();
    const residential = body.residential !== false;

    if (!state || state.length !== 2) {
      return NextResponse.json({ error: 'A valid state is required for shipping rates' }, { status: 400 });
    }

    if (!isUsZip(zip)) {
      return NextResponse.json({ error: 'A valid ZIP code is required for shipping rates' }, { status: 400 });
    }

    if (items.length === 0) {
      return NextResponse.json({ rates: [], source: 'fallback' });
    }

    // A stale cart can carry an id that is not a uuid. PostgREST rejects the
    // whole `in` filter for one bad value, so those lines are priced at the
    // default weight instead of taking the shipping quote down with them.
    const productIds = Array.from(
      new Set(
        items
          .map((item) => item.id)
          .filter((id): id is string => typeof id === 'string' && isUuid(id))
      )
    );

    const { data: products, error: productsError } = productIds.length
      ? await supabase.from('products').select('id, weight_lbs').in('id', productIds)
      : { data: [] as { id: string; weight_lbs: number | null }[], error: null };

    if (productsError) {
      console.error('Shipping rates: product lookup failed', productsError);
      return NextResponse.json({ error: 'Failed to load product weights' }, { status: 500 });
    }

    let totalWeight = 0;
    const packages: { weightLbs: number }[] = [];

    for (const item of items) {
      const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
      const product = products?.find((row) => row.id === item.id);
      const unitWeight = Number(product?.weight_lbs) > 0
        ? Number(product?.weight_lbs)
        : DEFAULT_WEIGHT_LBS;

      for (let unit = 0; unit < quantity; unit += 1) {
        totalWeight += unitWeight;
        packages.push({ weightLbs: Math.min(unitWeight, MAX_PACKAGE_WEIGHT_LBS) });
      }
    }

    if (totalWeight <= 0) {
      totalWeight = DEFAULT_WEIGHT_LBS;
      packages.push({ weightLbs: DEFAULT_WEIGHT_LBS });
    }

    // Checkout shows this text next to the shipping options, so a customer is
    // never told they are looking at live carrier rates when they are not.
    let warning: string | undefined = isUpsConfigured()
      ? undefined
      : 'Live carrier rates are not available — standard shipping has been applied.';

    if (isUpsConfigured()) {
      const cacheKey = `${zip}|${state}|${residential ? 'res' : 'com'}|${packages
        .map((pkg) => pkg.weightLbs.toFixed(2))
        .join(',')}`;

      const cached = rateCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return NextResponse.json({ rates: cached.rates, source: 'ups', carrier: 'ups', upsConfigured: true });
      }

      try {
        const rates = await getUpsRates({
          to: {
            street: address.street,
            city: address.city,
            state,
            zip,
            residential,
          },
          packages,
        });

        rateCache.set(cacheKey, { expiresAt: Date.now() + RATE_CACHE_TTL_MS, rates });
        return NextResponse.json({ rates, source: 'ups', carrier: 'ups', upsConfigured: true });
      } catch (error) {
        console.error('UPS rate lookup failed:', error);
        warning = 'Live UPS rates are unavailable right now — standard shipping has been applied.';
      }
    }

    let quote: ShippingQuote | null;
    try {
      quote = await tableRate({ totalWeight, residential, state, zip });
    } catch (error) {
      console.error('Shipping rate table quote failed:', error);
      return NextResponse.json(
        {
          rates: [],
          source: 'fallback',
          carrier: null,
          upsConfigured: isUpsConfigured(),
          code: 'SHIPPING_UNAVAILABLE',
          error: 'Delivery could not be priced right now — please try again or contact us.',
          warning: 'Delivery could not be priced right now — please try again or contact us.',
        },
        { status: 503 }
      );
    }

    // No rate row covers this address. Refusing is the point: silently quoting
    // $0 would ship the order for free.
    if (!quote) {
      return NextResponse.json(
        {
          rates: [],
          source: 'fallback',
          carrier: null,
          upsConfigured: isUpsConfigured(),
          code: 'SHIPPING_UNAVAILABLE',
          error: 'We do not deliver to this address yet.',
          warning: 'We do not deliver to this address yet — choose another address or contact us.',
        },
        { status: 422 }
      );
    }

    const rate: UpsRate = {
      code: 'standard',
      name: quote.name,
      amount: quote.amount,
      currency: 'USD',
      transitDays: null,
    };

    return NextResponse.json({
      rates: [rate],
      source: 'fallback',
      carrier: 'table',
      upsConfigured: isUpsConfigured(),
      warning,
    });
  } catch (error) {
    console.error('Shipping rate error:', error);
    return NextResponse.json({ error: 'Failed to quote shipping' }, { status: 500 });
  }
}
