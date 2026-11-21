import { NextRequest, NextResponse } from 'next/server';
import { stripe } from '@/lib/stripe';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { getCustomerNumber } from '@/lib/customer-number';
import { recordBookingPayment } from '@/lib/payment-settlement';
import { redeemBookingPromo } from '@/lib/promo';
import { depositFor } from '@/lib/payment-plans';
import { saveCardOnFileFromPaymentIntent } from '@/lib/card-on-file';
import { sendAppointmentConfirmation } from '@/lib/appointment-notifications';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(request: NextRequest) {
  if (!stripe) {
    return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });
  }

  const body = await request.text();
  const signature = request.headers.get('stripe-signature');

  if (!signature) {
    return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 });
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('STRIPE_WEBHOOK_SECRET not configured');
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }

  let event: Stripe.Event;

  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('Webhook signature verification failed:', message);
    return NextResponse.json({ error: `Webhook Error: ${message}` }, { status: 400 });
  }

  try {
    if (event.type === 'payment_intent.succeeded') {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      if (paymentIntent.metadata?.card_on_file_consent === 'true') {
        try {
          await saveCardOnFileFromPaymentIntent(paymentIntent);
        } catch (cardError) {
          console.error('Webhook: failed to set the card on file as default:', cardError);
        }
      }
      await processPayment(paymentIntent.metadata, paymentIntent.id, paymentIntent.amount, paymentIntent.receipt_email || undefined);
    } else if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      await processPayment(session.metadata || {}, session.payment_intent as string, session.amount_total || 0, session.customer_details?.email || undefined);
    }
  } catch (err) {
    console.error(`Error processing ${event.type}:`, err);
    return NextResponse.json({ error: 'Failed to process payment' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

async function processPayment(metadata: Stripe.Metadata, paymentId: string, amountCents: number, email?: string) {
  // Handle Booking
  if (metadata.booking_id) {
    await handleBookingPayment(paymentId, metadata.booking_id, amountCents, metadata, email);
  }

  // Handle Cart Items (if no booking_id, it's a cart-only purchase)
  if (metadata.cart_items && !metadata.booking_id) {
    await handleCartPurchase(paymentId, metadata.cart_items, amountCents, metadata, email);
  }
}

async function handleCartPurchase(paymentId: string, cartItemsStr: string, amountCents: number, metadata: Stripe.Metadata, stripeEmail?: string) {
  let cartItems: { id: string; quantity: number }[];
  try {
    cartItems = JSON.parse(cartItemsStr);
  } catch {
    console.error('Failed to parse cart_items');
    return;
  }

  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    console.error('Invalid cart_items');
    return;
  }

  const productIds = cartItems.map(item => item.id);
  const { data: products, error: productsError } = await supabase
    .from('products')
    .select('id, name, price')
    .in('id', productIds);

  if (productsError || !products) {
    console.error('Failed to fetch products:', productsError);
    return;
  }

  // The profiles protocol owns customer numbers; guests have none to read.
  const email = stripeEmail || metadata.guest_email;
  const userId = metadata.user_id;
  const customerNumber = await getCustomerNumber(supabase, userId);

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .insert({
      user_id: userId || null,
      customer_email: email || null,
      customer_number: customerNumber,
      total_amount: amountCents / 100,
      paid_amount: amountCents / 100,
      payment_status: 'paid',
      status: 'confirmed',
      payment_method: 'card',
      customer_legal_name: metadata.guest_name || null,
      scheduled_time: 'No Installation',
      install_type: 'Product Only',
      metadata: { ...metadata, stripe_payment_id: paymentId }
    })
    .select()
    .single();

  if (bookingError) {
    console.error('Failed to create booking for cart purchase:', bookingError);
    return;
  }

  await redeemBookingPromo(supabase, booking.id);

  const bookingItems = cartItems.map(item => {
    const product = products.find(p => p.id === item.id);
    return {
      booking_id: booking.id,
      product_id: item.id,
      quantity: item.quantity,
      price: product?.price || 0,
    };
  });

  const { error: itemsError } = await supabase
    .from('booking_items')
    .insert(bookingItems);

  if (itemsError) {
    console.error('Failed to create booking items:', itemsError);
  }

  // Keep the payment ledger complete for product-only orders. ON CONFLICT
  // makes this idempotent if Stripe delivers the event more than once.
  const { error: paymentRecordError } = await supabase
    .from('booking_payments')
    .upsert(
      {
        booking_id: booking.id,
        payment_intent_id: paymentId,
        amount: amountCents / 100,
        status: 'succeeded',
        payment_type: 'full',
        payment_method: 'card',
      },
      { onConflict: 'payment_intent_id', ignoreDuplicates: true }
    );

  if (paymentRecordError) {
    console.error('Failed to record cart purchase payment:', paymentRecordError);
  }

  // Log Audit for Purchase
  await supabase.from('audits').insert({
    action: 'PURCHASE',
    entity_type: 'booking',
    entity_id: booking.id,
    metadata: {
      amount: amountCents / 100,
      payment_id: paymentId,
      items: bookingItems,
      type: 'cart_purchase',
      customer_number: customerNumber
    }
  });

  console.log('Cart purchase booking created:', booking.id, 'with customer number:', customerNumber);
}

async function handleBookingPayment(paymentId: string, bookingId: string, amountCents: number, metadata: Stripe.Metadata, stripeEmail?: string) {
    const { data: booking, error: bookingFetchError } = await supabase
      .from('bookings')
      .select('user_id, total_amount, paid_amount, payment_status, status, customer_email, customer_legal_name, customer_preferred_name, booking_date, scheduled_time, tech_contact_phone, service_address, install_type, metadata')
      .eq('id', bookingId)
      .single();

    if (bookingFetchError || !booking) {
      console.error('Booking not found:', bookingId);
      return;
    }

    // The profiles protocol owns customer numbers; guests have none to read.
    const email = stripeEmail || booking.customer_email || metadata.guest_email;
    const userId = booking.user_id || metadata.user_id;
    const customerNumber = await getCustomerNumber(supabase, userId);

    const isArrivalFee = metadata.type === 'arrival_fee';
    const isDeposit = metadata.type === 'deposit';
    const isColoradoFee = metadata.co_retail_delivery_fee === 'true';
    // Pay-on-arrival captures the 30% down payment plus the $10 fee together.
    const capturedAmount = amountCents / 100;
    const metadataFee = Number(metadata.arrival_fee_cents) / 100;
    const arrivalFeeAmount = isArrivalFee
      ? Math.min(
          capturedAmount,
          Number.isFinite(metadataFee) && metadataFee > 0 ? metadataFee : 10
        )
      : 0;

    // One settlement rule for every path: record the capture once, keep arrival
    // fees out of the balance, and refund anything over the booking total.
    const settlement = await recordBookingPayment({
      bookingId,
      paymentIntentId: paymentId,
      amount: capturedAmount,
      paymentType: isArrivalFee
        ? 'deposit'
        : isDeposit
          ? 'deposit'
          : metadata.type === 'split_payment'
            ? 'split'
            : 'full',
      arrivalFeeAmount,
      paymentMethod: 'card',
    });

    if (!settlement.ok) {
      console.error('Failed to settle payment:', settlement.error);
      return;
    }

    await redeemBookingPromo(supabase, bookingId);

    const { paidAmount, isFullyPaid } = settlement;

    // A scheduled installation is confirmed once its 30% down payment is
    // collected, however many payments that took (including a split across
    // cards). Product-only orders have no appointment, so they still need the
    // whole total before they ship.
    const depositTarget = depositFor(Number(booking.total_amount) || 0);
    const downPaymentMet =
      Boolean(booking.scheduled_time) &&
      booking.scheduled_time !== 'No Installation' &&
      depositTarget > 0 &&
      paidAmount + 0.001 >= depositTarget;

    // Only a settled total, a scheduled 30% down payment, or the pay-on-arrival
    // fee confirms the booking; anything else leaves it pending.
    const confirmsBooking = isFullyPaid || isDeposit || isArrivalFee || downPaymentMet;
    const update: Record<string, unknown> = {
      paid_amount: paidAmount,
      payment_status: isFullyPaid ? 'paid' : 'partial',
      // Never clear a number the booking already carries.
      ...(customerNumber ? { customer_number: customerNumber } : {}),
      customer_email: email,
      payment_method: isArrivalFee ? 'arrival' : isDeposit || downPaymentMet ? 'deposit' : 'card',
      co_retail_delivery_fee_applied: isColoradoFee,
      fee_amount: isColoradoFee ? 0.29 : 0
    };

    if (confirmsBooking) {
      update.status = 'confirmed';
      update.expires_at = null;
    } else if (booking.status !== 'confirmed') {
      // Keep the slot held while the customer finishes paying the balance.
      update.expires_at = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    }

    if (isArrivalFee) update.arrival_fee_paid = true;

    const { error: updateError } = await supabase
      .from('bookings')
      .update(update)
      .eq('id', bookingId);

    if (updateError) {
      console.error('Failed to update booking:', updateError);
    }

    await supabase.from('audits').insert({
      action: 'PURCHASE',
      entity_type: 'booking',
      entity_id: bookingId,
      metadata: {
        amount: amountCents / 100,
        payment_id: paymentId,
        user_id: booking.user_id,
        type: isArrivalFee ? 'arrival_fee' : isDeposit ? 'deposit' : 'booking_payment',
        customer_number: customerNumber
      }
    });

    if (!updateError && confirmsBooking && !booking.metadata?.appointment_confirmation_sent_at) {
      try {
        await sendAppointmentConfirmation({
          ...booking,
          id: bookingId,
          customer_email: booking.customer_email || email,
          total_amount: Number(booking.total_amount || 0),
          paid_amount: paidAmount,
        });
      } catch (notificationError) {
        console.error('Booking confirmation notification failed:', notificationError);
      }
    }

    console.log('Booking payment confirmed:', bookingId, 'with customer number:', customerNumber);
}
