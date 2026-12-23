import { NextRequest, NextResponse } from 'next/server';
import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { createClient } from '@supabase/supabase-js';
import { ARRIVAL_FEE, depositFor, round2 } from '@/lib/payment-plans';
import { isSettleableIntentType, recordBookingPayment } from '@/lib/payment-settlement';
import { guardPaymentRequest } from '@/lib/payment-guard';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, { bucket: 'split-payment-confirm', limit: 40 });
  if (blocked) return blocked;

  try {
    const { paymentIntentId, bookingId, performedBy, performerMapId } = await request.json();

    if (!paymentIntentId || !bookingId) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!stripe) {
      return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });
    }

    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked) {
      return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    const metadata = paymentIntent.metadata || {};

    if (!isSettleableIntentType(metadata.type)) {
      return NextResponse.json(
        { error: 'This payment cannot be recorded here. Please contact us.' },
        { status: 400 }
      );
    }

    if (metadata.booking_id !== bookingId) {
      return NextResponse.json({ error: 'Payment intent does not match booking' }, { status: 400 });
    }

    if (paymentIntent.status !== 'succeeded') {
      return NextResponse.json({
        success: false,
        status: paymentIntent.status,
        message: 'Payment not yet complete'
      });
    }

    // Verify the amount Stripe actually captured is the amount this checkout
    // asked for, instead of trusting the intent id alone.
    const stagedAmount = Number(metadata.booking_amount);
    if (Number.isFinite(stagedAmount) && stagedAmount > 0) {
      if (Math.round(stagedAmount * 100) !== paymentIntent.amount) {
        return NextResponse.json(
          { error: 'Captured payment amount does not match the checkout amount' },
          { status: 400 }
        );
      }
    }

    const isArrivalFee = metadata.type === 'arrival_fee';
    if (isArrivalFee) {
      const depositCents = Number(metadata.deposit_cents);
      const feeCents = Number(metadata.arrival_fee_cents);
      if (
        Number.isFinite(depositCents) &&
        depositCents >= 0 &&
        Number.isFinite(feeCents) &&
        feeCents > 0 &&
        Math.round(depositCents + feeCents) !== paymentIntent.amount
      ) {
        return NextResponse.json(
          { error: 'Captured payment amount does not match the checkout amount' },
          { status: 400 }
        );
      }
    }

    const { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('payment_method, status, total_amount, scheduled_time')
      .eq('id', bookingId)
      .single();

    if (bookingError || !booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const paymentAmount = paymentIntent.amount / 100;
    const metadataFee = Number(metadata.arrival_fee_cents) / 100;
    const arrivalFeeAmount = isArrivalFee
      ? Math.min(paymentAmount, Number.isFinite(metadataFee) && metadataFee > 0 ? metadataFee : ARRIVAL_FEE)
      : 0;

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
                amount: Math.round(Number(entry.amount) * 100) / 100,
              });
            }
          }
        }
      } catch {
        // Ignore malformed metadata; the card payment still settles.
      }
    } else if (metadata.store_credit_id && Number(metadata.store_credit_amount) > 0) {
      intentCredits.push({
        id: String(metadata.store_credit_id),
        code: metadata.store_credit_code || '',
        amount: Math.round(Number(metadata.store_credit_amount) * 100) / 100,
      });
    }

    const settlement = await recordBookingPayment({
      bookingId,
      paymentIntentId,
      amount: paymentAmount,
      paymentType:
        isArrivalFee || metadata.type === 'deposit'
          ? 'deposit'
          : metadata.type === 'split_payment'
            ? 'split'
            : 'full',
      arrivalFeeAmount,
      paymentMethod: paymentIntent.payment_method_types?.[0] || 'card',
      performedBy: performedBy || null,
      performerMapId: performerMapId || null,
      storeCredits: intentCredits,
    });

    if (!settlement.ok) {
      return NextResponse.json({ error: settlement.error }, { status: 400 });
    }

    const { paidAmount, remainingAmount, isFullyPaid } = settlement;

    // A scheduled installation is confirmed once its 30% down payment is
    // collected, however many payments that took. Product-only orders have no
    // appointment, so they stay pending until the whole total is settled.
    const depositTarget = depositFor(Number(booking.total_amount) || 0);
    const downPaymentMet =
      Boolean(booking.scheduled_time) &&
      booking.scheduled_time !== 'No Installation' &&
      depositTarget > 0 &&
      paidAmount + 0.001 >= depositTarget;

    const updateData: Record<string, unknown> = {
      paid_amount: paidAmount,
      payment_status: isFullyPaid ? 'paid' : 'partial',
      payment_method:
        isArrivalFee || booking.payment_method === 'arrival'
          ? 'arrival'
          : downPaymentMet || metadata.type === 'deposit'
            ? 'deposit'
            : 'card',
    };
    if (isArrivalFee) updateData.arrival_fee_paid = true;

    if (isFullyPaid || downPaymentMet) {
      updateData.status = 'confirmed';
      updateData.expires_at = null;
    } else if (booking.status !== 'confirmed') {
      // Keep the slot held while the customer finishes paying the balance.
      updateData.expires_at = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    }

    const { error: updateError } = await supabase
      .from('bookings')
      .update(updateData)
      .eq('id', bookingId);

    if (updateError) {
      console.error('Failed to update booking:', updateError);
      return NextResponse.json({
        success: true,
        status: paymentIntent.status,
        warning: 'Payment succeeded but booking update failed'
      });
    }

    const { error: auditError } = await supabase
      .from('audits')
      .insert({
        performed_by: performedBy || null,
        performer_map_id: performerMapId || null,
        action: isFullyPaid ? 'PURCHASE_COMPLETE' : 'PARTIAL_PAYMENT',
        entity_type: 'payment',
        entity_id: bookingId,
        metadata: {
          payment_intent_id: paymentIntentId,
          amount: paymentIntent.amount / 100,
          recorded_amount: settlement.recordedAmount,
          refunded_amount: settlement.refundedAmount,
          payment_type: 'split_payment',
          total_booking_amount: round2(paidAmount + remainingAmount),
          paid_so_far: paidAmount,
          remaining: remainingAmount,
          is_fully_paid: isFullyPaid,
        }
      });

    if (auditError) {
      console.error('Error logging audit:', auditError);
    }

    return NextResponse.json({
      success: true,
      status: paymentIntent.status,
      paidAmount,
      remainingAmount,
      isFullyPaid,
      refundedAmount: settlement.refundedAmount,
      alreadyRecorded: settlement.alreadyRecorded,
    });
  } catch (err: unknown) {
    console.error('Split payment confirm error:', err);
    return NextResponse.json(
      { error: 'The payment could not be recorded. Please try again.' },
      { status: 500 }
    );
  }
}
