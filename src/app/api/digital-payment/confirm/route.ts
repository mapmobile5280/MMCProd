import { NextRequest, NextResponse } from 'next/server';
import { stripe, stripeGatewayBlocked, stripeMode } from '@/lib/stripe';
import { guardPaymentRequest } from '@/lib/payment-guard';
import { settleDigitalPurchase } from '@/lib/payment-records';

/**
 * Immediate confirmation for a digital purchase after Stripe.js reports
 * success. It is idempotent and shares the webhook's settlement helper, so the
 * order and ledger row appear right away and a webhook retry changes nothing.
 */
export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, {
    bucket: 'digital-payment-confirm',
    limit: 40,
  });
  if (blocked) return blocked;

  if (!stripe) {
    return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });
  }

  const gatewayBlocked = stripeGatewayBlocked();

  try {
    const { paymentIntentId } = await request.json();
    if (!paymentIntentId || typeof paymentIntentId !== 'string' || !paymentIntentId.startsWith('pi_')) {
      return NextResponse.json({ error: 'A payment reference is required.' }, { status: 400 });
    }

    const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (intent.metadata?.type !== 'digital_product') {
      return NextResponse.json(
        { error: 'That payment is not a digital product order.' },
        { status: 400 }
      );
    }
    if (intent.status !== 'succeeded') {
      return NextResponse.json(
        { error: 'The payment has not gone through yet.', status: intent.status },
        { status: 409 }
      );
    }

    // Mirror the checkout route's one controlled exception: the dedicated $1
    // digital test product may confirm while production is on a test key.
    const isDedicatedTest =
      stripeMode() === 'test' &&
      intent.metadata?.test_product === 'true';
    if (gatewayBlocked && !isDedicatedTest) {
      return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    }

    const result = await settleDigitalPurchase(
      paymentIntentId,
      intent.amount,
      intent.metadata || {},
      intent.receipt_email || undefined
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: 'The digital order could not be recorded. Please try again.' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        bookingId: result.orderId,
        alreadyRecorded: result.alreadyRecorded,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Digital payment confirm failed:', error);
    return NextResponse.json(
      { error: 'The digital order could not be recorded. Please try again.' },
      { status: 500 }
    );
  }
}
