import { stripe, stripeGatewayBlocked } from "@/lib/stripe";

/**
 * The Stripe side of the in-store split flow, in one place.
 *
 * The split route is the only caller. Keeping the gateway lookup here means the
 * counter flow can be checked without a live Stripe account: a test replaces
 * this one module, and the route still runs its real code.
 */
export function inStoreGateway(): {
  stripe: typeof stripe;
  blocked: string | null;
} {
  return { stripe, blocked: stripeGatewayBlocked() };
}
