import { stripe, stripeGatewayBlocked } from "@/lib/stripe";

/**
 * Every customer account gets one Stripe customer, keyed by the Supabase user
 * id in metadata. Payment methods saved during checkout attach to it and are
 * listed in the account area.
 */
export async function findOrCreateStripeCustomer({
  userId,
  email,
  name,
}: {
  userId?: string | null;
  email?: string | null;
  name?: string | null;
}) {
  if (!stripe || !userId || stripeGatewayBlocked()) return null;
  const normalizedEmail = email?.trim().toLowerCase() || null;

  try {
    if (normalizedEmail) {
      const existing = await stripe.customers.list({ email: normalizedEmail, limit: 10 });
      const match =
        existing.data.find((customer) => customer.metadata?.user_id === userId) ||
        existing.data.find((customer) => !customer.metadata?.user_id);

      if (match) {
        if (match.metadata?.user_id !== userId) {
          await stripe.customers.update(match.id, { metadata: { ...match.metadata, user_id: userId } });
        }
        return match;
      }
    }

    // One account gets one Stripe customer: a retried request reuses the first
    // customer instead of making a second one.
    return await stripe.customers.create(
      {
        email: normalizedEmail || undefined,
        name: name || undefined,
        metadata: { user_id: userId },
      },
      { idempotencyKey: `customer-${userId}` }
    );
  } catch (error) {
    console.error("Stripe customer lookup failed:", error);
    return null;
  }
}
