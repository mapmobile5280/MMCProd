import Stripe from 'stripe';

const stripeSecretKey = process.env.STRIPE_SECRET_KEY;

if (!stripeSecretKey) {
  console.warn('STRIPE_SECRET_KEY is not defined in environment variables');
}

export const stripe = stripeSecretKey
  ? new Stripe(stripeSecretKey, {
      // The default Node https client hangs in the Cloudflare Workers runtime;
      // the fetch client works in both Node 18+ and workerd.
      httpClient: Stripe.createFetchHttpClient(),
    })
  : null;
