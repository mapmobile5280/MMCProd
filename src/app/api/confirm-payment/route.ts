import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getCustomerNumber } from '@/lib/customer-number';
import { sendAppointmentConfirmation } from '@/lib/appointment-notifications';
import { ARRIVAL_FEE, depositFor } from '@/lib/payment-plans';
import { isSettleableIntentType, recordBookingPayment } from '@/lib/payment-settlement';
import { redeemBookingPromo } from '@/lib/promo';
import { saveCardOnFileFromPaymentIntent } from '@/lib/card-on-file';
import { guardPaymentRequest } from '@/lib/payment-guard';
import { incompleteProfileResponse } from '@/lib/require-profile';

/**
 * The amount this checkout asked Stripe to capture, derived from the intent's
 * own metadata. Intent ids alone are not proof that the right amount was
 * charged, so this guards against mismatched or tampered intents.
 */
function expectedAmountCents(paymentIntent: Stripe.PaymentIntent): number | null {
  if (paymentIntent.metadata.type === 'arrival_fee') {
    // Pay-on-arrival collects the 30% down payment and the $10 fee together.
    const depositCents = Number(paymentIntent.metadata.deposit_cents);
    const feeCents = Number(paymentIntent.metadata.arrival_fee_cents);
    if (Number.isFinite(depositCents) && depositCents >= 0 && Number.isFinite(feeCents) && feeCents > 0) {
      return Math.round(depositCents + feeCents);
    }
    return Math.round(ARRIVAL_FEE * 100);
  }
  const staged = Number(paymentIntent.metadata.booking_amount);
  return Number.isFinite(staged) && staged > 0 ? Math.round(staged * 100) : null;
}

export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, { bucket: 'confirm-payment', limit: 40 });
  if (blocked) return blocked;

  if (!stripe) {
    return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });
  }

  const gatewayBlocked = stripeGatewayBlocked();
  if (gatewayBlocked) {
    return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
  }

  try {
    const { paymentIntentId, bookingId: providedBookingId } = await request.json();

    if (!paymentIntentId) {
      return NextResponse.json({ error: 'Missing paymentIntentId' }, { status: 400 });
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    const { metadata } = paymentIntent;

    // Holds, restocking fees, technician add-on charges and in-store card
    // parts each have their own handler. Crediting them here would record the
    // same money twice or settle the wrong kind of charge.
    if (!isSettleableIntentType(metadata.type)) {
      return NextResponse.json(
        { error: 'This payment cannot be recorded here. Please contact us.' },
        { status: 400 }
      );
    }

    const metadataBookingId = metadata.booking_id;

    // The payer comes from Stripe's own metadata, not from the request body, so
    // this gate cannot be sidestepped by leaving a field out. A capture that is
    // refused here is still recorded by the Stripe webhook, which is the
    // settlement backstop for every intent.
    if (metadata.user_id) {
      const profileBlocked = await incompleteProfileResponse(metadata.user_id);
      if (profileBlocked) return profileBlocked;
    }

    // Never credit a payment to a booking it was not created for.
    if (providedBookingId && metadataBookingId && providedBookingId !== metadataBookingId) {
      return NextResponse.json(
        { error: 'Payment intent does not match this booking' },
        { status: 400 }
      );
    }

    // A payment is only credited to the booking its own metadata names. An id
    // from the request alone is not proof of what was paid for.
    if (!metadataBookingId && providedBookingId) {
      return NextResponse.json(
        { error: 'This payment is not linked to a booking. Please contact us.' },
        { status: 400 }
      );
    }

    let bookingId = metadataBookingId || providedBookingId;
    const isArrivalFee = metadata.type === 'arrival_fee';
    const isDeposit = metadata.type === 'deposit';

    const expectedCents = expectedAmountCents(paymentIntent);
    if (expectedCents !== null && expectedCents !== paymentIntent.amount) {
      return NextResponse.json(
        { error: 'Captured payment amount does not match the checkout amount' },
        { status: 400 }
      );
    }

    // The card used for this installation payment is the card authorized for
    // the late-cancellation restocking fee. Make it the customer's default so
    // an admin charge has one unambiguous payment method to use. Only a valid,
    // matched payment reaches this point.
    if (paymentIntent.status === 'succeeded' && metadata.card_on_file_consent === 'true') {
      try {
        await saveCardOnFileFromPaymentIntent(paymentIntent);
      } catch (cardError) {
        // A saved-card failure must not undo a captured payment.
        console.error('Failed to set the card on file as default:', cardError);
      }
    }

    // The profiles protocol owns customer numbers; guests have none to read.
    const email = paymentIntent.receipt_email || metadata.guest_email;
    const userId = metadata.user_id;
    const customerNumber = await getCustomerNumber(supabase, userId);

    if (paymentIntent.status === 'succeeded') {
      const paymentAmount = paymentIntent.amount / 100;
      // The arrival fee rides along with the 30% down payment in one intent but
      // is never credited toward the booking total.
      const metadataFee = Number(metadata.arrival_fee_cents) / 100;
      const arrivalFeeAmount = isArrivalFee
        ? Math.min(paymentAmount, Number.isFinite(metadataFee) && metadataFee > 0 ? metadataFee : ARRIVAL_FEE)
        : 0;
      const billablePaymentAmount = Math.max(0, Math.round((paymentAmount - arrivalFeeAmount) * 100) / 100);

      // A repeated confirm must not make a second order for the same payment:
      // if this intent is already in the ledger, use the booking it paid.
      if (!bookingId) {
        const { data: settled } = await supabase
          .from('booking_payments')
          .select('booking_id')
          .eq('payment_intent_id', paymentIntentId)
          .maybeSingle();
        if (settled?.booking_id) bookingId = settled.booking_id;
      }

      // If no booking exists, create one from metadata
      if (!bookingId && (metadata.type === 'cart_with_install' || metadata.type === 'arrival_fee' || isDeposit)) {
        const { data: newBooking, error: createError } = await supabase
          .from('bookings')
          .insert({
            user_id: metadata.user_id || null,
            customer_email: email || null,
            customer_number: customerNumber,
            service_id: metadata.service_id || null,
            vehicle_id: metadata.vehicle_id || null,
            address_id: metadata.address_id || null,
            booking_date: metadata.booking_date || null,
            scheduled_time: metadata.scheduled_time || null,
            customer_legal_name: metadata.customer_legal_name || null,
            customer_preferred_name: metadata.customer_preferred_name || null,
            address_type: metadata.address_type || 'residential',
            business_install_authorized: metadata.business_install_authorized === 'true',
            tech_contact_phone: metadata.tech_contact_phone || null,
            payment_method: isArrivalFee ? 'arrival' : isDeposit ? 'deposit' : 'card',
            total_amount: Number(
              metadata.total_booking_amount || metadata.booking_amount || metadata.total_amount || 0
            ),
            // The arrival fee is a separate convenience charge, so it never
            // counts toward the booking total.
            paid_amount: isArrivalFee ? billablePaymentAmount : paymentAmount,
            payment_status: isArrivalFee || isDeposit ? 'partial' : 'paid',
            status: 'confirmed',
            arrival_fee_paid: isArrivalFee,
          })
          .select()
          .single();

        if (createError) {
          console.error('Failed to create booking from metadata:', createError);
          return NextResponse.json({ error: 'Failed to create booking' }, { status: 500 });
        }

        bookingId = newBooking.id;
      }

      if (!bookingId) {
        // Nothing to attach the payment to (e.g. a legacy cart-only intent).
        // The Stripe webhook still records it, so this is not an error for the buyer.
        return NextResponse.json({
          success: true,
          status: paymentIntent.status,
          recorded: false,
          message: 'Payment captured; order recorded by the payment webhook.'
        });
      }

      const { data: booking, error: bookingError } = await supabase
        .from('bookings')
        .select(
          'user_id, total_amount, payment_method, tech_contact_phone, customer_email, customer_legal_name, customer_preferred_name, booking_date, scheduled_time, status, service_address, install_type, metadata'
        )
        .eq('id', bookingId)
        .single();

      if (bookingError || !booking) {
        return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
      }

      const paymentType = isArrivalFee
        ? 'deposit'
        : isDeposit
          ? 'deposit'
          : metadata.type === 'split_payment'
            ? 'split'
            : 'full';

      // One settlement rule for every path: record the capture once, keep the
      // arrival fee out of the balance, and refund anything over the total.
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
        paymentType,
        arrivalFeeAmount,
        paymentMethod: paymentIntent.payment_method_types?.[0] || 'card',
        storeCredits: intentCredits,
      });

      if (!settlement.ok) {
        return NextResponse.json({ error: settlement.error }, { status: 400 });
      }

      // Record the promo only after money moved, so an abandoned checkout never
      // burns a code. The unique booking index makes a retry harmless.
      await redeemBookingPromo(supabase, bookingId);

      const { paidAmount: newPaidAmount, remainingAmount, isFullyPaid, alreadyRecorded } = settlement;
      const totalAmount = Number(booking.total_amount);

      // A scheduled installation is booked as soon as its 30% down payment is
      // collected, however many payments that took. Product-only orders have no
      // appointment, so they still need the whole total before they ship.
      const depositTarget = depositFor(totalAmount);
      const downPaymentMet =
        Boolean(booking.scheduled_time) &&
        booking.scheduled_time !== 'No Installation' &&
        depositTarget > 0 &&
        newPaidAmount + 0.001 >= depositTarget;

      const updateData: Record<string, unknown> = {
        paid_amount: newPaidAmount,
        payment_status: isFullyPaid ? 'paid' : 'partial',
        // Never clear a number the booking already carries.
        ...(customerNumber ? { customer_number: customerNumber } : {}),
        customer_email: email
      };

      if (isArrivalFee) {
        // Keep pay-on-arrival intact so the remaining balance is collected on site.
        updateData.payment_method = 'arrival';
        updateData.arrival_fee_paid = true;
      } else if (isDeposit || downPaymentMet) {
        updateData.payment_method = 'deposit';
      } else if (paymentType === 'split') {
        updateData.payment_method = booking.payment_method === 'arrival' ? 'arrival' : 'card';
      } else {
        updateData.payment_method = 'card';
      }

      // A payment against the balance only books the job when it settles the
      // total, covers the scheduled 30% down payment, or pays the arrival fee.
      // Product-only orders stay pending until the whole total is in.
      const confirmsBooking = isFullyPaid || isDeposit || isArrivalFee || downPaymentMet;
      if (confirmsBooking) {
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

      // Lower stock as soon as the order is confirmed. The SQL function marks
      // the booking, so the Stripe webhook that may arrive later is a no-op.
      if (confirmsBooking) {
        const { error: stockError } = await supabase.rpc('decrement_booking_stock', {
          p_booking_id: bookingId,
        });
        if (stockError) {
          console.error('Failed to decrement stock for booking:', bookingId, stockError);
        }
      }

      // Notify the customer once, when the booking first becomes confirmed.
      if (updateData.status === 'confirmed' && !booking.metadata?.appointment_confirmation_sent_at) {
        try {
          await sendAppointmentConfirmation({
            ...booking,
            id: bookingId,
            customer_email: booking.customer_email || email,
            total_amount: totalAmount,
            paid_amount: newPaidAmount,
          });
        } catch (notificationError) {
          // A failed notification must not fail a payment that already captured.
          console.error('Booking confirmation notification failed:', notificationError);
        }
      }

      return NextResponse.json({ 
        success: true, 
        status: paymentIntent.status,
        bookingStatus: confirmsBooking ? 'confirmed' : 'pending',
        paidAmount: newPaidAmount,
        remainingAmount,
        isFullyPaid,
        alreadyRecorded,
        refundedAmount: settlement.refundedAmount,
        customerNumber
      });
    }

    return NextResponse.json({ 
      success: false, 
      status: paymentIntent.status,
      message: 'Payment not yet complete'
    });
  } catch (err: unknown) {
    console.error('Confirm payment error:', err);
    return NextResponse.json(
      { error: 'The payment could not be recorded. Please try again.' },
      { status: 500 }
    );
  }
}
