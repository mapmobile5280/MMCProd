import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { stripe } from "@/lib/stripe";
import { findOrCreateStripeCustomer } from "@/lib/stripe-customer";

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

export async function GET(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
    const user = await getUser(request);
    if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const customer = await findOrCreateStripeCustomer({
      userId: user.id,
      email: user.email,
      name: user.user_metadata?.full_name || user.user_metadata?.name,
    });
    if (!customer) return NextResponse.json({ cards: [] });

    const methods = await stripe.paymentMethods.list({ customer: customer.id, type: "card" });
    const defaultMethod = customer.invoice_settings?.default_payment_method;
    const defaultId =
      typeof defaultMethod === "string" ? defaultMethod : defaultMethod?.id ?? null;

    return NextResponse.json({
      cards: methods.data.map((method) => ({
        id: method.id,
        brand: method.card?.brand || "card",
        last4: method.card?.last4 || "••••",
        expMonth: method.card?.exp_month || null,
        expYear: method.card?.exp_year || null,
        isDefault: method.id === defaultId,
      })),
    });
  } catch (error) {
    console.error("Payment methods GET error:", error);
    return NextResponse.json({ error: "Could not load saved cards" }, { status: 500 });
  }
}

/**
 * Starts saving a new card. The card itself is collected by Stripe Elements and
 * attached to the customer by the SetupIntent, never by our servers.
 */
export async function POST(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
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

/** Marks one of the customer's saved cards as the default. */
export async function PATCH(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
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

    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: id },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Payment methods PATCH error:", error);
    return NextResponse.json({ error: "Could not update the default card" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    if (!stripe) return NextResponse.json({ error: "Payments are not configured" }, { status: 503 });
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

    await stripe.paymentMethods.detach(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Payment methods DELETE error:", error);
    return NextResponse.json({ error: "Could not remove saved card" }, { status: 500 });
  }
}
