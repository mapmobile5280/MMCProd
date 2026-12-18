import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { stripe, stripeGatewayBlocked } from "@/lib/stripe";
import { findOrCreateStripeCustomer } from "@/lib/stripe-customer";
import { getActiveJobs, placeCardHold, releaseSettledCardHolds } from "@/lib/card-on-file";
import { RESTOCKING_FEE } from "@/lib/restocking-policy";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function getUser(request: NextRequest) {
  const header = request.headers.get("authorization") || "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const { data } = await supabase.auth.getUser(header.slice(7).trim());
  return data?.user ?? null;
}

/**
 * The card that pays for an open job has to stay usable. Reading the open jobs
 * fails closed: if we cannot tell, removals are refused rather than stranding a
 * fee with no card to collect it from.
 */
async function readActiveJobs(userId: string) {
  try {
    const summary = await getActiveJobs(userId);
    return { ...summary, error: false as const };
  } catch {
    return {
      count: null,
      bookingIds: [] as string[],
      holdBookingIds: [] as string[],
      error: true as const,
    };
  }
}

export async function GET(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked) return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const customer = await findOrCreateStripeCustomer({
      userId: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || user.user_metadata?.name,
    });
    if (!customer) {
      return NextResponse.json({
        cards: [],
        cardPolicy: {
          activeJobs: 0,
          holdAmount: RESTOCKING_FEE,
          purchaseCardId: null,
          changingPurchaseCardRequiresHold: false,
        },
      });
    }

    // Return any $20 that is past its settlement window before listing cards,
    // so a finished job never leaves money held.
    await releaseSettledCardHolds({
      userId: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || user.user_metadata?.name,
    });

    const [methods, active] = await Promise.all([
      stripe.paymentMethods.list({ customer: customer.id, type: "card" }),
      readActiveJobs(user.id),
    ]);

    const defaultMethod = customer.invoice_settings?.default_payment_method;
    const purchaseCardId =
      typeof defaultMethod === "string" ? defaultMethod : defaultMethod?.id ?? null;

    return NextResponse.json({
      cards: methods.data.map((method) => ({
        id: method.id,
        brand: method.card?.brand || "card",
        last4: method.card?.last4 || "••••",
        expMonth: method.card?.exp_month || null,
        expYear: method.card?.exp_year || null,
        isDefault: method.id === purchaseCardId,
      })),
      cardPolicy: {
        activeJobs: active.count,
        holdAmount: RESTOCKING_FEE,
        purchaseCardId,
        // A $20 authorization is only needed while a job still depends on the
        // card. Without an open job a card can be added, swapped or removed
        // freely.
        changingPurchaseCardRequiresHold: (active.count ?? 0) > 0,
      },
    });
  } catch (error) {
    console.error("Payment methods GET error:", error);
    return NextResponse.json({ error: "Could not load saved cards" }, { status: 500 });
  }
}

/**
 * Starts saving a new card. The card itself is collected by Stripe Elements and
 * attached to the customer by the SetupIntent, never by our servers. No hold is
 * placed here: an extra card costs nothing, and the $20 authorization belongs to
 * the moment the card paying for an open job is actually changed.
 */
export async function POST(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked) return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const customer = await findOrCreateStripeCustomer({
      userId: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || user.user_metadata?.name,
    });
    if (!customer) {
      return NextResponse.json({ error: "Could not open a billing profile" }, { status: 503 });
    }

    const setupIntent = await stripe.setupIntents.create({
      customer: customer.id,
      payment_method_types: ["card"],
      usage: "off_session",
      metadata: { user_id: user.id },
    });

    return NextResponse.json({ clientSecret: setupIntent.client_secret });
  } catch (error) {
    console.error("Payment methods POST error:", error);
    return NextResponse.json({ error: "Could not start adding a card" }, { status: 500 });
  }
}

/**
 * Marks one of the customer's saved cards as the default.
 *
 * While a job is open this is a change to the card that pays for it, so the new
 * card must authorize the $20 restocking fee first, once per open job. That
 * authorization is a hold, not a charge: it is captured only if the
 * late-change fee applies to that job.
 */
export async function PATCH(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked) return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const body = await request.json();
    const id = String(body?.id || "");
    if (!id) return NextResponse.json({ error: "Card id required" }, { status: 400 });

    const customer = await findOrCreateStripeCustomer({
      userId: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || user.user_metadata?.name,
    });
    if (!customer) return NextResponse.json({ error: "No saved payment methods" }, { status: 404 });

    const method = await stripe.paymentMethods.retrieve(id);
    const owner = typeof method.customer === "string" ? method.customer : method.customer?.id;
    if (owner !== customer.id) {
      return NextResponse.json({ error: "Card not found" }, { status: 404 });
    }

    const active = await readActiveJobs(user.id);
    if (active.error) {
      return NextResponse.json(
        { error: "Could not check your open jobs. Please try again." },
        { status: 503 }
      );
    }

    const currentDefault = customer.invoice_settings?.default_payment_method;
    const currentDefaultId =
      typeof currentDefault === "string" ? currentDefault : currentDefault?.id ?? null;

    if (active.count && currentDefaultId !== id) {
      const placed = await placeCardHold({
        customerId: customer.id,
        paymentMethodId: id,
        userId: user.id,
        bookingIds: active.holdBookingIds,
      });

      if (!placed.ok) {
        return NextResponse.json(
          {
            error: placed.error,
            requiresAction: placed.requiresAction || false,
            // The browser shows the bank prompt with this secret, then asks again.
            clientSecret: placed.clientSecret || null,
          },
          { status: placed.status || 402 }
        );
      }

      await stripe.customers.update(customer.id, {
        invoice_settings: { default_payment_method: id },
      });

      // One hold per open job, so the customer is told the real amount held.
      return NextResponse.json({
        ok: true,
        holdAmount: placed.amount,
        holdsPlaced: placed.holds.length,
      });
    }

    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: id },
    });

    return NextResponse.json({ ok: true, holdAmount: 0, holdsPlaced: 0 });
  } catch (error) {
    console.error("Payment methods PATCH error:", error);
    return NextResponse.json({ error: "Could not update the default card" }, { status: 500 });
  }
}

/**
 * Removes a saved card, but never the one an open job still depends on.
 *
 * With more than one card the customer can make another card the default (which
 * places the $20 authorization) and then remove the old one. The only card on
 * file cannot be removed while a job is open, because the fee would then have no
 * card to charge.
 */
export async function DELETE(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked) return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const body = await request.json();
    const id = String(body?.id || "");
    if (!id) return NextResponse.json({ error: "Card id required" }, { status: 400 });

    const customer = await findOrCreateStripeCustomer({
      userId: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || user.user_metadata?.name,
    });
    if (!customer) return NextResponse.json({ error: "No saved payment methods" }, { status: 404 });

    const method = await stripe.paymentMethods.retrieve(id);
    const owner = typeof method.customer === "string" ? method.customer : method.customer?.id;
    if (owner !== customer.id) {
      return NextResponse.json({ error: "Card not found" }, { status: 404 });
    }

    const active = await readActiveJobs(user.id);
    if (active.error) {
      return NextResponse.json(
        { error: "Could not check your open jobs. Please try again." },
        { status: 503 }
      );
    }

    if (active.count) {
      const methods = await stripe.paymentMethods.list({ customer: customer.id, type: "card", limit: 100 });
      const defaultMethod = customer.invoice_settings?.default_payment_method;
      const defaultId =
        typeof defaultMethod === "string" ? defaultMethod : defaultMethod?.id ?? null;

      if (methods.data.length <= 1) {
        return NextResponse.json(
          {
            error:
              "Add a replacement card before removing the only card on file while a job is still open. The $20 fee needs a card it can charge.",
          },
          { status: 409 }
        );
      }

      if (id === defaultId) {
        return NextResponse.json(
          {
                          error: `Make another card the default first. Changing the card that pays for an open job places a $${RESTOCKING_FEE.toFixed(
                2
              )} authorization hold on the new card for each open job.`,
          },
          { status: 409 }
        );
      }
    }

    // A hold that sits on this card must not stay open after the card is gone:
    // nothing could ever capture it and the customer could not see it.
    try {
      const intents = await stripe.paymentIntents.list({ customer: customer.id, limit: 100 });
      for (const intent of intents.data) {
        if (intent.status !== "requires_capture") continue;
        const held =
          typeof intent.payment_method === "string"
            ? intent.payment_method
            : intent.payment_method?.id ?? null;
        if (held !== id) continue;
        try {
          await stripe.paymentIntents.cancel(intent.id, { cancellation_reason: "abandoned" });
        } catch (cancelError) {
          console.error("Could not release a card hold on a removed card:", cancelError);
        }
      }
    } catch (listError) {
      console.error("Could not list card holds before removing a card:", listError);
    }

    // Detaching the default card leaves a default that points at a dead card,
    // so later charges fail on an id Stripe no longer knows. Clear it first.
    const currentDefault = customer.invoice_settings?.default_payment_method;
    const currentDefaultId =
      typeof currentDefault === "string" ? currentDefault : currentDefault?.id ?? null;
    if (currentDefaultId === id) {
      await stripe.customers.update(customer.id, {
        invoice_settings: { default_payment_method: "" },
      });
    }

    await stripe.paymentMethods.detach(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Payment methods DELETE error:", error);
    return NextResponse.json({ error: "Could not remove saved card" }, { status: 500 });
  }
}
