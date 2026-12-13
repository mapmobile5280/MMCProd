import Stripe from 'stripe';

const stripeSecretKey = process.env.STRIPE_SECRET_KEY;

if (!stripeSecretKey) {
  console.warn('STRIPE_SECRET_KEY is not defined in environment variables');
}

/**
 * Which Stripe gateway this server holds. "live" moves real money; "test"
 * never does. A production deployment must never post a card refund on the
 * test gateway, because the return looks settled while the customer's card was
 * never credited.
 */
export type StripeMode = "live" | "test" | "none";

export function stripeMode(): StripeMode {
  if (!stripeSecretKey) return "none";
  return /^(sk|rk)_live_/.test(stripeSecretKey) ? "live" : "test";
}

/**
 * Why this server must not move money right now, or null when it may.
 *
 * A production deployment with a test key would "charge" and "refund" on the
 * test gateway: the screen reports success while no real money moved. Every
 * route that creates a payment or a refund asks this first, so the shop refuses
 * plainly instead of pretending.
 */
export function stripeGatewayBlocked(): string | null {
  if (process.env.VERCEL_ENV !== "production") return null;
  const mode = stripeMode();
  if (mode === "live") return null;
  return mode === "none"
    ? "Card payments are not available: this server has no Stripe key. Please contact us."
    : "Card payments are not available: this server has no live Stripe key. Please contact us.";
}

export const stripe = stripeSecretKey
  ? new Stripe(stripeSecretKey, {
      // The default Node https client hangs in the Cloudflare Workers runtime;
      // the fetch client works in both Node 18+ and workerd.
      httpClient: Stripe.createFetchHttpClient(),
      // A dropped connection is retried by the library. Every refund and capture
      // already carries an idempotency key, so a retry cannot move money twice.
      maxNetworkRetries: 2,
    })
  : null;
