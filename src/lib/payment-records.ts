import type Stripe from 'stripe';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getCustomerNumber } from '@/lib/customer-number';
import { round2 } from '@/lib/payment-plans';
import { insertLedgerOnce } from '@/lib/payment-settlement';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asUuid(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value : null;
}

type OrderRow = { id: string; stripe_payment_id?: string | null };

async function findOrderForIntent(paymentIntentId: string): Promise<OrderRow | null> {
  const { data } = await supabase
    .from('bookings')
    .select('id, stripe_payment_id')
    .eq('stripe_payment_id', paymentIntentId)
    .maybeSingle();
  return (data as OrderRow | null) || null;
}

type CreateOrderOnceInput = {
  paymentIntentId: string;
  order: Record<string, unknown>;
};

/**
 * Create exactly one order for a PaymentIntent. The unique index on
 * bookings.stripe_payment_id is the final guard; if a racing webhook or confirm
 * request inserted first, the existing order is returned instead of a second.
 */
async function createOrderOnce(
  input: CreateOrderOnceInput
): Promise<{ ok: true; order: OrderRow; created: boolean } | { ok: false; error: string }> {
  const existing = await findOrderForIntent(input.paymentIntentId);
  if (existing) return { ok: true, order: existing, created: false };

  const { data, error } = await supabase
    .from('bookings')
    .insert({ ...input.order, stripe_payment_id: input.paymentIntentId })
    .select()
    .single();

  if (!error && data) {
    return { ok: true, order: data as OrderRow, created: true };
  }

  if (error && (error.code === '23505' || /duplicate key/i.test(error.message || ''))) {
    const raced = await findOrderForIntent(input.paymentIntentId);
    if (raced) return { ok: true, order: raced, created: false };
  }

  console.error('Failed to create order for PaymentIntent:', input.paymentIntentId, error);
  return { ok: false, error: error?.message || 'Failed to create order' };
}

export type SettleDigitalResult =
  | { ok: false; error: string }
  | { ok: true; orderId: string; alreadyRecorded: boolean };

/**
 * A successful digital product PaymentIntent gets a normal Product Only order,
 * its booking item and its ledger row. Digital products never touch stock.
 */
export async function settleDigitalPurchase(
  paymentIntentId: string,
  amountCents: number,
  metadata: Stripe.Metadata | Record<string, unknown>,
  receiptEmail?: string
): Promise<SettleDigitalResult> {
  const meta = (metadata || {}) as Record<string, string | undefined>;
  const productId = String(meta.product_id || '').trim();
  const amount = round2(amountCents / 100);

  if (!productId || !UUID.test(productId)) {
    const review = await createReviewOrder(
      paymentIntentId,
      amountCents,
      meta,
      receiptEmail,
      'digital_product_missing_id'
    );
    return review.ok
      ? { ok: true, orderId: review.orderId, alreadyRecorded: review.alreadyRecorded }
      : review;
  }

  const { data: product } = await supabase
    .from('products')
    .select('id, name, price, is_digital')
    .eq('id', productId)
    .maybeSingle();

  const userId = asUuid(meta.user_id);
  const email = meta.customer_email || meta.guest_email || receiptEmail || null;
  const productName = String(product?.name || meta.product_name || 'Digital product');
  const customerNumber = await getCustomerNumber(supabase, userId);
  const existing = await findOrderForIntent(paymentIntentId);

  const orderResult = await createOrderOnce({
    paymentIntentId,
    order: {
      user_id: userId,
      customer_email: email,
      customer_number: customerNumber,
      customer_legal_name: meta.customer_name || meta.guest_name || null,
      total_amount: amount,
      paid_amount: amount,
      payment_status: 'paid',
      status: 'confirmed',
      payment_method: 'card',
      scheduled_time: 'No Installation',
      install_type: 'Product Only',
      metadata: {
        ...meta,
        source: 'digital_purchase',
        order_kind: 'digital',
        stripe_payment_id: paymentIntentId,
        product_id: productId,
        product_name: productName,
        is_digital: true,
      },
    },
  });
  if (!orderResult.ok) return orderResult;

  const order = orderResult.order;

  if (orderResult.created) {
    const { error: itemError } = await supabase.from('booking_items').insert({
      booking_id: order.id,
      product_id: productId,
      quantity: 1,
      price: amount,
    });
    if (itemError) {
      console.error('Failed to create booking item for digital purchase:', itemError);
    }
  }

  const ledger = await insertLedgerOnce({
    booking_id: order.id,
    payment_intent_id: paymentIntentId,
    amount,
    payment_type: 'full',
    status: 'succeeded',
    payment_method: 'card',
  });
  if (!ledger.ok) return { ok: false, error: ledger.error };

  if (orderResult.created && !existing) {
    await supabase.from('audits').insert({
      action: 'PURCHASE',
      entity_type: 'booking',
      entity_id: order.id,
      metadata: {
        amount,
        payment_id: paymentIntentId,
        type: 'digital_product',
        product_id: productId,
        product_name: productName,
        customer_number: customerNumber,
      },
    });
  }

  return { ok: true, orderId: order.id, alreadyRecorded: !orderResult.created || ledger.alreadyRecorded };
}

export type SettleReviewResult =
  | { ok: false; error: string }
  | { ok: true; orderId: string; alreadyRecorded: boolean };

/**
 * Last-resort order for a successful PaymentIntent with missing or unknown
 * metadata. The money is never dropped: it lands in an order and ledger row
 * flagged for admin review, where staff can inspect or refund it.
 */
export async function createReviewOrder(
  paymentIntentId: string,
  amountCents: number,
  metadata: Stripe.Metadata | Record<string, unknown>,
  receiptEmail: string | undefined,
  reason: string
): Promise<SettleReviewResult> {
  const meta = (metadata || {}) as Record<string, string | undefined>;
  const amount = round2(amountCents / 100);
  const userId = asUuid(meta.user_id);
  const email = receiptEmail || meta.customer_email || meta.guest_email || null;
  const customerNumber = await getCustomerNumber(supabase, userId);
  const existing = await findOrderForIntent(paymentIntentId);

  const orderResult = await createOrderOnce({
    paymentIntentId,
    order: {
      user_id: userId,
      customer_email: email,
      customer_number: customerNumber,
      customer_legal_name: meta.customer_name || meta.guest_name || null,
      total_amount: amount,
      paid_amount: amount,
      payment_status: 'paid',
      status: 'pending',
      payment_method: 'card',
      scheduled_time: 'No Installation',
      install_type: 'Product Only',
      metadata: {
        ...meta,
        source: 'payment_review',
        stripe_payment_id: paymentIntentId,
        needs_review: true,
        review_reason: reason,
      },
    },
  });
  if (!orderResult.ok) return orderResult;

  const order = orderResult.order;
  const ledger = await insertLedgerOnce({
    booking_id: order.id,
    payment_intent_id: paymentIntentId,
    amount,
    payment_type: 'full',
    status: 'succeeded',
    payment_method: 'card',
    notes: `Successful PaymentIntent flagged for admin review: ${reason}`,
  });
  if (!ledger.ok) return { ok: false, error: ledger.error };

  if (!existing && !ledger.alreadyRecorded) {
    await supabase.from('audits').insert({
      action: 'PAYMENT_REVIEW',
      entity_type: 'booking',
      entity_id: order.id,
      metadata: {
        payment_intent_id: paymentIntentId,
        amount,
        reason,
        stripe_metadata: meta,
        customer_number: customerNumber,
      },
    });
  }

  return { ok: true, orderId: order.id, alreadyRecorded: !orderResult.created || ledger.alreadyRecorded };
}
