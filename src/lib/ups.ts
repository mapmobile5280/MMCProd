/**
 * UPS Rating API (v2403, "Shop") client.
 *
 * Credentials and the ship-from address come from environment variables:
 *   UPS_CLIENT_ID, UPS_CLIENT_SECRET, UPS_ACCOUNT_NUMBER
 *   UPS_SHIPPER_NAME, UPS_SHIPPER_ADDRESS, UPS_SHIPPER_CITY,
 *   UPS_SHIPPER_STATE, UPS_SHIPPER_ZIP, UPS_SHIPPER_COUNTRY (default US)
 *   UPS_ENV = production | test (default production; test uses wwwcie.ups.com)
 *
 * Nothing here ever runs in the browser.
 */

const TEST_BASE = 'https://wwwcie.ups.com';
const PROD_BASE = 'https://onlinetools.ups.com';

// Services we offer at checkout, keyed by UPS service code.
const SERVICE_NAMES: Record<string, string> = {
  '03': 'UPS Ground',
  '12': 'UPS 3 Day Select',
  '02': 'UPS 2nd Day Air',
  '13': 'UPS Next Day Air Saver',
  '01': 'UPS Next Day Air',
};

const ALLOWED_SERVICES = Object.keys(SERVICE_NAMES);

const TOKEN_SAFETY_MS = 5 * 60 * 1000;
const UPS_TIMEOUT_MS = 9000;

export interface UpsRate {
  code: string;
  name: string;
  amount: number;
  currency: string;
  transitDays: number | null;
}

interface UpsShipper {
  name: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  country: string;
}

interface UpsDestination {
  street?: string;
  city?: string;
  state: string;
  zip: string;
  country?: string;
  residential?: boolean;
}

let tokenCache: { token: string; expiresAt: number } | null = null;

function baseUrl() {
  // UPS_API_BASE exists for local/mocked testing only.
  if (process.env.UPS_API_BASE) return process.env.UPS_API_BASE.replace(/\/$/, '');
  return (process.env.UPS_ENV || 'production').toLowerCase() === 'test' ? TEST_BASE : PROD_BASE;
}

function shipper(): UpsShipper {
  return {
    name: process.env.UPS_SHIPPER_NAME || 'MAPmobile',
    street: process.env.UPS_SHIPPER_ADDRESS || '',
    city: process.env.UPS_SHIPPER_CITY || '',
    state: (process.env.UPS_SHIPPER_STATE || '').toUpperCase(),
    zip: (process.env.UPS_SHIPPER_ZIP || '').trim(),
    country: (process.env.UPS_SHIPPER_COUNTRY || 'US').toUpperCase(),
  };
}

export function isUpsConfigured(): boolean {
  const from = shipper();
  return Boolean(
    process.env.UPS_CLIENT_ID &&
      process.env.UPS_CLIENT_SECRET &&
      process.env.UPS_ACCOUNT_NUMBER &&
      from.street &&
      from.city &&
      from.state &&
      from.zip
  );
}

function addressPayload(address: {
  street?: string;
  city?: string;
  state: string;
  zip: string;
  country?: string;
  residential?: boolean;
}) {
  return {
    AddressLine: [address.street || ''].filter(Boolean),
    City: address.city || '',
    StateProvinceCode: address.state,
    PostalCode: address.zip,
    CountryCode: address.country || 'US',
    ...(address.residential ? { ResidentialAddressIndicator: 'Y' } : {}),
  };
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPS_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function requestToken(force = false): Promise<string> {
  if (!force && tokenCache && tokenCache.expiresAt > Date.now()) {
    return tokenCache.token;
  }

  const clientId = process.env.UPS_CLIENT_ID as string;
  const clientSecret = process.env.UPS_CLIENT_SECRET as string;
  const credentials = btoa(`${clientId}:${clientSecret}`);

  const response = await fetchWithTimeout(`${baseUrl()}/security/v1/oauth/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${credentials}`,
    },
    body: 'grant_type=client_credentials',
  });

  const data = (await response.json().catch(() => null)) as
    | { access_token?: string; expires_in?: string; status?: string }
    | null;

  if (!response.ok || !data?.access_token) {
    throw new Error(
      `UPS authentication failed (${response.status})${data?.status ? `: ${data.status}` : ''}`
    );
  }

  const expiresInSeconds = Number(data.expires_in || 0);
  tokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + Math.max(0, expiresInSeconds * 1000 - TOKEN_SAFETY_MS),
  };

  return data.access_token;
}

function serviceName(code: string): string {
  return SERVICE_NAMES[code] || `UPS Service ${code}`;
}

/**
 * Shop UPS services for a domestic shipment. Returns rated services sorted by
 * price. Throws on configuration/auth/network errors so callers can fall back.
 */
export async function getUpsRates(options: {
  to: UpsDestination;
  packages: { weightLbs: number }[];
}): Promise<UpsRate[]> {
  if (!isUpsConfigured()) {
    throw new Error('UPS is not configured');
  }

  const from = shipper();
  const accountNumber = process.env.UPS_ACCOUNT_NUMBER as string;

  const packages = options.packages
    .map((pkg) => Math.min(150, Math.max(0.1, Number(pkg.weightLbs) || 2.5)))
    .slice(0, 20)
    .map((weight) => ({
      PackagingType: { Code: '02', Description: 'Customer Supplied Package' },
      PackageWeight: { UnitOfMeasurement: { Code: 'LBS', Description: 'Pounds' }, Weight: weight.toFixed(2) },
    }));

  if (packages.length === 0) {
    throw new Error('No shippable packages');
  }

  const payload = {
    RateRequest: {
      Request: {
        RequestOption: 'Shop',
        TransactionReference: { CustomerContext: 'MAPmobile checkout' },
      },
      Shipment: {
        Shipper: {
          Name: from.name,
          ShipperNumber: accountNumber,
          Address: addressPayload(from),
        },
        ShipTo: {
          Address: addressPayload({
            street: options.to.street,
            city: options.to.city,
            state: options.to.state,
            zip: options.to.zip,
            country: options.to.country,
            residential: options.to.residential,
          }),
        },
        ShipFrom: {
          Name: from.name,
          Address: addressPayload(from),
        },
        PaymentDetails: {
          ShipmentCharge: [{ Type: '01', BillShipper: { AccountNumber: accountNumber } }],
        },
        ShipmentRatingOptions: { NegotiatedRatesIndicator: 'Y' },
        NumOfPieces: String(packages.length),
        Package: packages,
      },
    },
  };

  const send = async (token: string) =>
    fetchWithTimeout(`${baseUrl()}/api/rating/v2403/shop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        transId: crypto.randomUUID().replace(/-/g, '').slice(0, 32),
        transactionSrc: 'MAPmobile',
      },
      body: JSON.stringify(payload),
    });

  let response = await send(await requestToken());

  // Cached token can be revoked/expire early; retry once with a fresh token.
  if (response.status === 401) {
    tokenCache = null;
    response = await send(await requestToken(true));
  }

  const data = (await response.json().catch(() => null)) as any;

  if (!response.ok) {
    const message =
      data?.response?.errors?.[0]?.message ||
      data?.errors?.[0]?.message ||
      `UPS rate request failed (${response.status})`;
    throw new Error(message);
  }

  const rated = data?.RateResponse?.RatedShipment;
  if (!Array.isArray(rated)) {
    throw new Error('UPS returned no rates');
  }

  const rates: UpsRate[] = [];

  for (const shipment of rated) {
    const code = String(shipment?.Service?.Code || '').padStart(2, '0');
    if (!ALLOWED_SERVICES.includes(code)) continue;

    const amount = Number(
      shipment?.NegotiatedRates?.NetSummaryCharges?.GrandTotal?.MonetaryValue ??
        shipment?.TotalCharges?.MonetaryValue
    );

    if (!Number.isFinite(amount) || amount <= 0) continue;

    rates.push({
      code,
      name: serviceName(code),
      amount: Math.round(amount * 100) / 100,
      currency: String(
        shipment?.TotalCharges?.CurrencyCode ||
          shipment?.NegotiatedRates?.NetSummaryCharges?.GrandTotal?.CurrencyCode ||
          'USD'
      ),
      transitDays: shipment?.GuaranteedDelivery?.BusinessDaysInTransit
        ? Number(shipment.GuaranteedDelivery.BusinessDaysInTransit)
        : null,
    });
  }

  if (rates.length === 0) {
    throw new Error('UPS returned no usable rates for this address');
  }

  // One option per service code, cheapest first.
  const seen = new Set<string>();
  return rates
    .sort((a, b) => a.amount - b.amount)
    .filter((rate) => {
      if (seen.has(rate.code)) return false;
      seen.add(rate.code);
      return true;
    });
}
