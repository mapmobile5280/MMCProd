import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { stripe, stripeGatewayBlocked, stripeMode } from "@/lib/stripe";
import { guardPaymentRequest } from "@/lib/payment-guard";
import { DIGITAL_TEST_PRODUCT_ID } from "@/lib/digital-product";
import { getServerUser } from "@/lib/supabase-server";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Create a PaymentIntent for one digital product.
 *
 * The price always comes from the database, never from the browser. Digital
 * products need no shipping address and no tax quote here: the intent is just
 * the product price.
 *
 * In Stripe test mode only, the caller may send `testToken` (for example
 * `pm_card_visa`) to confirm the intent immediately on the real Stripe API.
 * This is accepted only for the dedicated $1 digital test product. Test tokens
 * are refused on a live key.
 */
export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, {
    bucket: "digital-payment",
    limit: 30,
  });
  if (blocked) return blocked;

  if (!stripe) {
    return NextResponse.json(
      { error: "Stripe is not configured." },
      { status: 503 }
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    productId?: string;
    testToken?: string;
  };
  const productId = typeof body.productId === "string" ? body.productId.trim() : "";
  if (!productId) {
    return NextResponse.json({ error: "Product id is required." }, { status: 400 });
  }

  const mode = stripeMode();
  const testToken = typeof body.testToken === "string" ? body.testToken.trim() : "";
  if (testToken) {
    if (mode !== "test") {
      return NextResponse.json(
        { error: "Test tokens are only accepted while Stripe is in test mode." },
        { status: 400 }
      );
    }
    if (!/^(pm_|tok_)[A-Za-z0-9_]+$/.test(testToken)) {
      return NextResponse.json({ error: "Invalid test token." }, { status: 400 });
    }
  }

  try {
    const { data: product, error: productError } = await supabase
      .from("products")
      .select("id, name, price, is_digital, active")
      .eq("id", productId)
      .maybeSingle();

    if (productError) {
      console.error("Digital payment product lookup failed:", productError);
      return NextResponse.json(
        { error: "Could not load this product." },
        { status: 500 }
      );
    }
    if (!product) {
      return NextResponse.json({ error: "Product not found." }, { status: 404 });
    }
    if (!product.active) {
      return NextResponse.json(
        { error: "This product is not available." },
        { status: 400 }
      );
    }
    if (!product.is_digital) {
      return NextResponse.json(
        { error: "This is not a digital product." },
        { status: 400 }
      );
    }

    const amountCents = Math.round(Number(product.price) * 100);
    if (!Number.isFinite(amountCents) || amountCents < 50) {
      return NextResponse.json(
        { error: "This product has no payable price." },
        { status: 400 }
      );
    }

    // Production normally refuses a test gateway. The dedicated $1 digital
    // test product is the one controlled exception: it exists only to prove
    // the production path can call the real Stripe test API.
    const isDedicatedTestProduct =
      product.id === DIGITAL_TEST_PRODUCT_ID &&
      product.is_digital === true &&
      amountCents === 100;
    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked && !(mode === "test" && isDedicatedTestProduct)) {
      return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    }

    // Attach the signed-in buyer when there is one, so the order lands in
    // their account. Guests can still buy with an emailed receipt.
    const user = await getServerUser();
    const params: Stripe.PaymentIntentCreateParams = {
      amount: amountCents,
      currency: "usd",
      automatic_payment_methods: { enabled: true },
      description: `Digital product: ${String(product.name).slice(0, 120)}`,
      ...(user?.email ? { receipt_email: user.email } : {}),
      metadata: {
        type: "digital_product",
        product_id: String(product.id),
        product_name: String(product.name).slice(0, 120),
        is_digital: "true",
        test_product: product.id === DIGITAL_TEST_PRODUCT_ID ? "true" : "false",
        ...(user?.id ? { user_id: user.id } : {}),
        ...(user?.email ? { customer_email: user.email } : {}),
        ...(user?.user_metadata?.full_name
          ? { customer_name: String(user.user_metadata.full_name).slice(0, 120) }
          : {}),
      },
    };

    let intent = await stripe.paymentIntents.create(params, {
      idempotencyKey: `digital-${product.id}-${amountCents}-${Math.floor(Date.now() / 60000)}`,
    });

    if (testToken) {
      if (intent.status !== "succeeded") {
        intent = await stripe.paymentIntents.confirm(intent.id, {
          payment_method: testToken,
          return_url:
            process.env.NEXT_PUBLIC_SITE_URL || "https://mapmobileco.vercel.app",
        });
      }
    }

    return NextResponse.json({
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      amount: amountCents / 100,
      currency: "usd",
      status: intent.status,
      livemode: intent.livemode,
      mode,
      product: {
        id: product.id,
        name: product.name,
        price: Number(product.price),
      },
    });
  } catch (error) {
    const stripeError = error as { message?: string; code?: string };
    console.error("Digital payment intent failed:", stripeError.message || error);
    return NextResponse.json(
      {
        error: testToken
          ? "The test payment could not be completed."
          : "The card payment could not be started. Please try again.",
        ...(stripeError.code ? { code: stripeError.code } : {}),
      },
      { status: testToken ? 402 : 503 }
    );
  }
}
