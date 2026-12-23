import { NextRequest, NextResponse } from 'next/server';
import { stripe, stripeGatewayBlocked, stripeMode } from '@/lib/stripe';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { getCustomerNumber } from '@/lib/customer-number';
import {
  insertLedgerOnce,
  isSettleableIntentType,
  recordBookingPayment,
  settleRestockingFee,
  settleSplitCard,
  settleTechnicianCharge,
} from '@/lib/payment-settlement';
import { createReviewOrder, settleDigitalPurchase } from '@/lib/payment-records';
import { redeemBookingPromo } from '@/lib/promo';
import { billablePaidAmount, depositFor, round2, type LedgerRow } from '@/lib/payment-plans';
import { saveCardOnFileFromPaymentIntent } from '@/lib/card-on-file';
import { sendAppointmentConfirmation } from '@/lib/appointment-notifications';
import { CO_RETAIL_DELIVERY_FEE } from '@/lib/stripe-tax';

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

  // A test-key server in production must not settle test events against real
  // bookings, and a test event must never settle on a live server (or back).
  const mode = stripeMode();
  if (stripeGatewayBlocked() || mode === 'none' || (mode === 'live') !== event.livemode) {
    console.warn('Webhook ignored: Stripe mode does not match this deployment', {
      eventId: event.id,
      eventType: event.type,
      livemode: event.livemode,
      mode,
    });
    return NextResponse.json({ received: true, ignored: true });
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
    } else if (
      event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded'
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      const sessionIntent =
        typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id;
      // A delayed payment method finishes after the session. Only a paid
      // session is settled; an unpaid one is left for its own event.
      if (sessionIntent && session.payment_status === 'paid') {
        await processPayment(session.metadata || {}, sessionIntent, session.amount_total || 0, session.customer_details?.email || undefined);
      }
    } else if (event.type === 'charge.refunded') {
      await handleChargeRefunded(event.data.object as Stripe.Charge);
    } else if (
      event.type === 'refund.created' ||
      event.type === 'refund.updated' ||
      event.type === 'refund.failed'
    ) {
      await recordStripeRefund(event.data.object as Stripe.Refund);
    } else if (event.type === 'charge.dispute.created') {
      await handleDisputeCreated(event.data.object as Stripe.Dispute);
    } else if (event.type === 'charge.dispute.closed') {
      await handleDisputeClosed(event.data.object as Stripe.Dispute);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`Error processing ${event.type}:`, err);
    await recordWebhookEvent(event, 'failed', message);
    return NextResponse.json({ error: 'Failed to process payment' }, { status: 500 });
  }

  await recordWebhookEvent(event, 'ok', null);
  return NextResponse.json({ received: true });
}

async function recordWebhookEvent(event: Stripe.Event, status: 'ok' | 'failed', error: string | null) {
  try {
    await supabase.from('stripe_webhook_events').upsert(
      {
        event_id: event.id,
        event_type: event.type,
        status,
        error,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'event_id' }
    );
  } catch (logError) {
    console.error('Failed to record webhook event:', logError);
  }
}

async function processPayment(metadata: Stripe.Metadata, paymentId: string, amountCents: number, email?: string) {
  const type = String(metadata.type || '');
  const amount = amountCents / 100;

  // Digital products are normal orders too: Product Only, with a ledger row,
  // so they show in admin and can be refunded through the website.
  if (type === 'digital_product') {
    const result = await settleDigitalPurchase(paymentId, amountCents, metadata, email);
    if (!result.ok) throw new Error(`Failed to settle digital purchase: ${result.error}`);
    return;
  }

  if (metadata.booking_id) {
    const bookingId = metadata.booking_id;

    // A card authorization becomes money only when it is captured; at that
    // point it is the same late-cancellation fee as a normal restocking charge.
    if (type === 'card_hold' || type === 'restocking_fee') {
      const result = await settleRestockingFee({
        bookingId,
        paymentIntentId: paymentId,
        amount,
        metadata: {
          policy_version: metadata.policy_version || undefined,
          restocking_fee_attempt: metadata.attempt || undefined,
        },
      });
      if (!result.ok) {
        if (result.error === 'Booking not found') {
          await createReviewOrder(paymentId, amountCents, metadata, email, 'booking_not_found');
          return;
        }
        throw new Error(`Failed to settle restocking fee: ${result.error}`);
      }
      if (!result.alreadyRecorded) {
        await supabase.from('audits').insert({
          action: 'RESTOCKING_FEE',
          entity_type: 'booking',
          entity_id: bookingId,
          metadata: { amount, payment_intent_id: paymentId, source: 'stripe_webhook' },
        });
      }
      return;
    }

    if (type === 'technician_additional_charge') {
      const result = await settleTechnicianCharge({
        bookingId,
        paymentIntentId: paymentId,
        amount,
        notes: metadata.notes || null,
        performedBy: metadata.performed_by || null,
      });
      if (!result.ok) {
        if (result.error === 'Booking not found') {
          await createReviewOrder(paymentId, amountCents, metadata, email, 'booking_not_found');
          return;
        }
        throw new Error(`Failed to settle technician charge: ${result.error}`);
      }
      if (!result.alreadyRecorded) {
        await supabase.from('audits').insert({
          action: 'PURCHASE',
          entity_type: 'payment',
          entity_id: bookingId,
          metadata: {
            payment_intent_id: paymentId,
            amount,
            payment_type: 'technician_additional_charge',
            notes: metadata.notes || '',
            new_total_amount: result.newTotalAmount,
            source: 'stripe_webhook',
          },
        });
      }
      return;
    }

    if (type === 'in_store_split_card') {
      const notes = [
        `In-store split (card) · job ${bookingId.slice(0, 8)}`,
        metadata.salesman ? `salesman ${metadata.salesman}` : null,
        metadata.note || null,
        metadata.operator_email ? `by ${metadata.operator_email}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 300);
      const result = await settleSplitCard({
        bookingId,
        paymentIntentId: paymentId,
        amount,
        performedBy: metadata.operator_id || null,
        performerMapId: metadata.salesman || null,
        notes,
      });
      if (!result.ok) {
        if (result.error === 'Booking not found') {
          await createReviewOrder(paymentId, amountCents, metadata, email, 'booking_not_found');
          return;
        }
        throw new Error(`Failed to settle in-store card payment: ${result.error}`);
      }
      if (!result.alreadyRecorded) {
        await supabase.from('audits').insert({
          action: 'PURCHASE',
          entity_type: 'booking',
          entity_id: bookingId,
          metadata: {
            amount,
            payment_id: paymentId,
            payment_type: 'in_store_split_card',
            source: 'stripe_webhook',
          },
        });
      }
      return;
    }

    // Booking, deposit, arrival fee, split payment and cart-with-install all
    // share the one idempotent ledger rule.
    await handleBookingPayment(paymentId, bookingId, amountCents, metadata, email);
    return;
  }

  // Legacy cart-only purchase with no booking_id yet.
  if (metadata.cart_items) {
    await handleCartPurchase(paymentId, metadata.cart_items, amountCents, metadata, email);
    return;
  }

  // Every successful PaymentIntent must leave a record. Unknown or incomplete
  // metadata creates a flagged review order instead of disappearing silently.
  const review = await createReviewOrder(paymentId, amountCents, metadata, email, 'unknown_payment_type');
  if (!review.ok) throw new Error(`Failed to record unmatched payment: ${review.error}`);
}

async function handleCartPurchase(paymentId: string, cartItemsStr: string, amountCents: number, metadata: Stripe.Metadata, stripeEmail?: string) {
  let cartItems: { id: string; quantity: number }[];
  try {
    cartItems = JSON.parse(cartItemsStr);
  } catch {
    console.error('Failed to parse cart_items');
    await createReviewOrder(paymentId, amountCents, metadata, stripeEmail, 'invalid_cart_metadata');
    return;
  }

  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    console.error('Invalid cart_items');
    await createReviewOrder(paymentId, amountCents, metadata, stripeEmail, 'invalid_cart_metadata');
    return;
  }

  // Stripe can deliver the same event twice. One payment must make one order,
  // so an order already saved for this intent is returned unchanged. The unique
  // index on stripe_payment_id also blocks a racing delivery at the database.
  const { data: existingOrder } = await supabase
    .from('bookings')
    .select('id')
    .eq('stripe_payment_id', paymentId)
    .maybeSingle();
  if (existingOrder) {
    console.info('Cart purchase already recorded for intent:', paymentId);
    return;
  }

  const productIds = cartItems.map(item => item.id);
  const { data: products, error: productsError } = await supabase
    .from('products')
    .select('id, name, price')
    .in('id', productIds);

  if (productsError || !products) {
    console.error('Failed to fetch products:', productsError);
    await createReviewOrder(paymentId, amountCents, metadata, stripeEmail, 'cart_products_missing');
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
      stripe_payment_id: paymentId,
      metadata: { ...metadata, stripe_payment_id: paymentId }
    })
    .select()
    .single();

  if (bookingError) {
    if (bookingError.code === '23505' || /duplicate key/i.test(bookingError.message || '')) {
      console.info('Cart purchase already recorded for intent:', paymentId);
      return;
    }
    console.error('Failed to create booking for cart purchase:', bookingError);
    throw new Error(`Failed to create booking for cart purchase: ${bookingError.message}`);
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
  } else {
    // One order lowers stock once, even if Stripe delivers this event again.
    const { error: stockError } = await supabase.rpc('decrement_booking_stock', {
      p_booking_id: booking.id,
    });
    if (stockError) {
      console.error('Failed to decrement stock for cart purchase:', booking.id, stockError);
    }
  }

  // Keep the payment ledger complete for product-only orders. The unique
  // constraint makes this idempotent if Stripe delivers the event more than once.
  const paymentRecord = await insertLedgerOnce({
    booking_id: booking.id,
    payment_intent_id: paymentId,
    amount: amountCents / 100,
    status: 'succeeded',
    payment_type: 'full',
    payment_method: 'card',
  });

  if (!paymentRecord.ok) {
    throw new Error(`Failed to record cart purchase payment: ${paymentRecord.error}`);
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

/** The ledger is the balance: every change writes it, then recalculates. */
async function recomputeBookingBalance(bookingId: string) {
  const { data: booking } = await supabase
    .from('bookings')
    .select('total_amount')
    .eq('id', bookingId)
    .maybeSingle();

  const { data: rows } = await supabase
    .from('booking_payments')
    .select('amount, status, payment_type')
    .eq('booking_id', bookingId);

  // Arrival fees and restocking fees are charged on top of the job total, so
  // they are never counted as money paid toward it.
  const collected = billablePaidAmount(
    (rows || []).filter((row) => row.status === 'succeeded') as LedgerRow[]
  );
  const paid = Math.max(0, collected);
  const total = round2(Number(booking?.total_amount || 0));
  const paymentStatus = paid <= 0 ? 'unpaid' : paid + 0.001 >= total ? 'paid' : 'partial';

  await supabase
    .from('bookings')
    .update({ paid_amount: paid, payment_status: paymentStatus })
    .eq('id', bookingId);
}

/**
 * A refund made in the Stripe dashboard never passes through this app, so the
 * ledger would still show the customer as paid. Each such refund is recorded
 * once, keyed by the Stripe refund id, and the balance is recalculated.
 */
async function handleChargeRefunded(charge: Stripe.Charge) {
  const paymentIntentId =
    typeof charge.payment_intent === 'string'
      ? charge.payment_intent
      : charge.payment_intent?.id;
  if (!paymentIntentId || !stripe) return;

  // The charge only carries its most recent refunds; a long-lived job may have
  // more, so read the full list before deciding what is missing.
  let refunds: Stripe.Refund[] = charge.refunds?.data || [];
  try {
    const list = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 100 });
    refunds = list.data;
  } catch (listError) {
    console.error('Could not list the refunds on an intent:', listError);
  }

  for (const refund of refunds) {
    await recordStripeRefund(refund, paymentIntentId);
  }
}

/**
 * Writes one Stripe refund into the ledger, once. A succeeded refund is added
 * or flipped from pending; a failed refund stops counting. Refunds this app
 * sent are already in the ledger under `stripe-refund-<id>` and are updated the
 * same way, so a pending card refund becomes final without a second row.
 */
async function recordStripeRefund(refund: Stripe.Refund, paymentIntentId?: string | null) {
  const intentId =
    paymentIntentId ||
    (typeof refund.payment_intent === 'string'
      ? refund.payment_intent
      : refund.payment_intent?.id) ||
    null;

  const ledgerId = `stripe-refund-${refund.id}`;
  let { data: existing } = await supabase
    .from('booking_payments')
    .select('id, booking_id, status')
    .eq('provider_refund_id', refund.id)
    .maybeSingle();
  if (!existing && refund.metadata?.refund_request_id) {
    const byRequest = await supabase
      .from('booking_payments')
      .select('id, booking_id, status')
      .eq('refund_request_id', refund.metadata.refund_request_id)
      .maybeSingle();
    existing = byRequest.data || null;
  }
  if (!existing) {
    const byLedger = await supabase
      .from('booking_payments')
      .select('id, booking_id, status')
      .eq('payment_intent_id', ledgerId)
      .maybeSingle();
    existing = byLedger.data || null;
  }

  if (refund.status === 'failed' || refund.status === 'canceled') {
    if (!existing || existing.status === 'failed') return;
    await supabase
      .from('booking_payments')
      .update({ status: 'failed', provider_refund_id: refund.id })
      .eq('id', existing.id);
    await recomputeBookingBalance(existing.booking_id);
    await supabase.from('audits').insert({
      action: 'REFUND_FAILED',
      entity_type: 'booking',
      entity_id: existing.booking_id,
      metadata: {
        source: 'stripe_webhook',
        stripe_refund_id: refund.id,
        amount: round2(refund.amount / 100),
        status: refund.status,
      },
    });
    return;
  }

  // A pending refund is recorded when Stripe reports it final.
  if (refund.status !== 'succeeded') return;

  if (existing) {
    if (existing.status === 'succeeded') return;
    await supabase
      .from('booking_payments')
      .update({ status: 'succeeded', provider_refund_id: refund.id })
      .eq('id', existing.id);
    await recomputeBookingBalance(existing.booking_id);
    return;
  }

  // A refund this app sent carries its own metadata. Its ledger row is written
  // before the Stripe call, so if no row exists this is an overpayment or ERP
  // refund that is already reflected elsewhere.
  if (refund.metadata?.source || refund.metadata?.invoice_number || refund.metadata?.return_number) {
    return;
  }

  if (!intentId) return;

  const { data: payment } = await supabase
    .from('booking_payments')
    .select('booking_id')
    .eq('payment_intent_id', intentId)
    .maybeSingle();

  if (!payment?.booking_id) {
    // ERP invoice money is recorded by the return screen, not this ledger.
    console.info('Refund on an intent with no booking ledger row:', intentId, refund.id);
    return;
  }

  const { error: recordError } = await supabase.from('booking_payments').insert({
    booking_id: payment.booking_id,
    payment_intent_id: ledgerId,
    provider_refund_id: refund.id,
    amount: -round2(refund.amount / 100),
    payment_type: 'refund',
    status: 'succeeded',
    payment_method: 'card',
    notes: `Refund ${refund.id} made in Stripe`,
  });

  if (recordError) {
    console.error('Failed to record a Stripe dashboard refund:', recordError);
    return;
  }

  await recomputeBookingBalance(payment.booking_id);
  await supabase.from('audits').insert({
    action: 'REFUND',
    entity_type: 'booking',
    entity_id: payment.booking_id,
    metadata: {
      source: 'stripe_webhook',
      stripe_refund_id: refund.id,
      payment_intent_id: intentId,
      amount: round2(refund.amount / 100),
    },
  });
}

/** A disputed charge is money at risk, so a hold row lowers the balance and flags the order. */
async function handleDisputeCreated(dispute: Stripe.Dispute) {
  const paymentIntentId =
    typeof dispute.payment_intent === 'string'
      ? dispute.payment_intent
      : dispute.payment_intent?.id;

  const { data: payment } = paymentIntentId
    ? await supabase
        .from('booking_payments')
        .select('booking_id')
        .eq('payment_intent_id', paymentIntentId)
        .maybeSingle()
    : { data: null };

  if (payment?.booking_id) {
    const held = await insertLedgerOnce({
      booking_id: payment.booking_id,
      payment_intent_id: `dispute-${dispute.id}`,
      amount: -round2(dispute.amount / 100),
      payment_type: 'dispute',
      status: 'succeeded',
      payment_method: 'card',
      notes: `Dispute ${dispute.id} opened (${dispute.reason || 'unknown reason'})`,
    });
    if (!held.ok) throw new Error(`Failed to hold disputed funds: ${held.error}`);

    const { data: booking } = await supabase
      .from('bookings')
      .select('metadata')
      .eq('id', payment.booking_id)
      .maybeSingle();
    const existingMeta = (booking?.metadata || {}) as Record<string, unknown>;
    await supabase
      .from('bookings')
      .update({
        metadata: {
          ...existingMeta,
          dispute_open: true,
          dispute_id: dispute.id,
          dispute_status: dispute.status,
          dispute_amount: round2(dispute.amount / 100),
          dispute_opened_at: existingMeta.dispute_opened_at || new Date().toISOString(),
        },
      })
      .eq('id', payment.booking_id);
    await recomputeBookingBalance(payment.booking_id);
  }

  // A redelivered event must not write a second audit row.
  const { data: alreadyLogged } = await supabase
    .from('audits')
    .select('id')
    .eq('action', 'DISPUTE_OPENED')
    .contains('metadata', { dispute_id: dispute.id })
    .maybeSingle();
  if (alreadyLogged) return;

  await supabase.from('audits').insert({
    action: 'DISPUTE_OPENED',
    entity_type: payment?.booking_id ? 'booking' : 'stripe',
    entity_id: payment?.booking_id || dispute.id,
    metadata: {
      dispute_id: dispute.id,
      amount: dispute.amount / 100,
      reason: dispute.reason,
      status: dispute.status,
      payment_intent_id: paymentIntentId || null,
    },
  });
}

async function handleDisputeClosed(dispute: Stripe.Dispute) {
  const { data: held } = await supabase
    .from('booking_payments')
    .select('id, booking_id, status')
    .eq('payment_intent_id', `dispute-${dispute.id}`)
    .maybeSingle();

  const won = dispute.status === 'won' || dispute.status === 'warning_closed';
  if (held?.booking_id) {
    // A won dispute releases the hold. A lost dispute keeps the negative row,
    // because that money is gone.
    if (won) {
      await supabase
        .from('booking_payments')
        .update({ status: 'failed', notes: `Dispute ${dispute.id} closed: ${dispute.status}` })
        .eq('id', held.id);
    } else {
      await supabase
        .from('booking_payments')
        .update({ notes: `Dispute ${dispute.id} closed: ${dispute.status}` })
        .eq('id', held.id);
    }
    await recomputeBookingBalance(held.booking_id);

    const { data: booking } = await supabase
      .from('bookings')
      .select('metadata')
      .eq('id', held.booking_id)
      .maybeSingle();
    const existingMeta = (booking?.metadata || {}) as Record<string, unknown>;
    await supabase
      .from('bookings')
      .update({
        metadata: {
          ...existingMeta,
          dispute_open: false,
          dispute_status: dispute.status,
          dispute_closed_at: existingMeta.dispute_closed_at || new Date().toISOString(),
          dispute_outcome: won ? 'won' : 'lost',
        },
      })
      .eq('id', held.booking_id);
  }

  // A redelivered event must not write a second audit row.
  const { data: alreadyLogged } = await supabase
    .from('audits')
    .select('id')
    .eq('action', 'DISPUTE_CLOSED')
    .contains('metadata', { dispute_id: dispute.id })
    .maybeSingle();
  if (alreadyLogged) return;

  await supabase.from('audits').insert({
    action: 'DISPUTE_CLOSED',
    entity_type: held?.booking_id ? 'booking' : 'stripe',
    entity_id: held?.booking_id || dispute.id,
    metadata: {
      dispute_id: dispute.id,
      amount: dispute.amount / 100,
      status: dispute.status,
      outcome: won ? 'won' : 'lost',
      released: won,
    },
  });
}

async function handleBookingPayment(paymentId: string, bookingId: string, amountCents: number, metadata: Stripe.Metadata, stripeEmail?: string) {
    const { data: booking, error: bookingFetchError } = await supabase
      .from('bookings')
      .select('user_id, total_amount, paid_amount, payment_status, status, customer_email, customer_legal_name, customer_preferred_name, booking_date, scheduled_time, tech_contact_phone, service_address, install_type, metadata')
      .eq('id', bookingId)
      .single();

    if (bookingFetchError || !booking) {
      console.error('Booking not found:', bookingId);
      await createReviewOrder(paymentId, amountCents, metadata, stripeEmail, 'booking_not_found');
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
    const intentCredits: Array<{ id: string; code?: string; amount: number }> = [];
    if (typeof metadata.store_credits === 'string' && metadata.store_credits) {
      try {
        const parsed = JSON.parse(metadata.store_credits);
        if (Array.isArray(parsed)) {
          for (const entry of parsed) {
            if (entry?.id && Number(entry?.amount) > 0) {
              intentCredits.push({
                id: String(entry.id),
                code: typeof entry.code === 'string' ? entry.code : '',
                amount: round2(Number(entry.amount)),
              });
            }
          }
        }
      } catch {
        // Bad metadata is ignored; the card payment still settles.
      }
    } else if (metadata.store_credit_id && Number(metadata.store_credit_amount) > 0) {
      intentCredits.push({
        id: String(metadata.store_credit_id),
        code: metadata.store_credit_code || '',
        amount: round2(Number(metadata.store_credit_amount)),
      });
    }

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
      storeCredits: intentCredits,
    });

    if (!settlement.ok) {
      // A paid intent that could not be written must be retried by Stripe, not
      // acknowledged with a 200 that loses the payment.
      throw new Error(`Failed to settle payment: ${settlement.error}`);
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
      fee_amount: isColoradoFee ? CO_RETAIL_DELIVERY_FEE : 0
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

    // A confirmed order lowers stock once. The SQL function locks the booking
    // and marks its metadata, so webhook retries and racing events cannot
    // subtract the same items twice.
    if (!updateError && confirmsBooking) {
      const { error: stockError } = await supabase.rpc('decrement_booking_stock', {
        p_booking_id: bookingId,
      });
      if (stockError) {
        console.error('Failed to decrement stock for booking:', bookingId, stockError);
      }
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

    if (!settlement.alreadyRecorded && metadata.type && !isSettleableIntentType(metadata.type)) {
      await supabase.from('audits').insert({
        action: 'PAYMENT_REVIEW',
        entity_type: 'booking',
        entity_id: bookingId,
        metadata: {
          payment_intent_id: paymentId,
          amount: capturedAmount,
          reason: 'unknown_intent_type',
          intent_type: metadata.type,
        },
      });
    }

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
