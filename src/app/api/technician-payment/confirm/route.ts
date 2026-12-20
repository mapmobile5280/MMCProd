import { NextRequest, NextResponse } from 'next/server';
import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { requireStaff } from '@/lib/api-auth';

export async function POST(request: NextRequest) {
  // Only a signed-in staff member may record a charge on a job.
  const auth = await requireStaff(request, { permission: 'tech.payments.charge' });
  if ('response' in auth) return auth.response;

  if (!stripe) {
    return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });
  }

  const gatewayBlocked = stripeGatewayBlocked();
  if (gatewayBlocked) {
    return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
  }

  try {
    const { paymentIntentId, bookingId, notes, performerMapId } = await request.json();
    // The signed-in staff member is the one who gets credited, not a name the
    // browser sends in the request body.
    const performedBy = auth.session.userId;

    if (!paymentIntentId || !bookingId) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);

    if (
      paymentIntent.metadata.type !== 'technician_additional_charge' ||
      paymentIntent.metadata.booking_id !== bookingId
    ) {
      return NextResponse.json(
        { error: 'That payment is not an additional charge for this job' },
        { status: 400 }
      );
    }

    const stagedCents = Number(paymentIntent.metadata.amount_cents);
    if (Number.isFinite(stagedCents) && stagedCents > 0 && Math.round(stagedCents) !== paymentIntent.amount) {
      return NextResponse.json(
        { error: 'Captured payment amount does not match the charge' },
        { status: 400 }
      );
    }

    if (paymentIntent.status !== 'succeeded') {
      return NextResponse.json({ 
        success: false, 
        status: paymentIntent.status,
        message: 'Payment not yet complete'
      });
    }

    const paymentAmount = paymentIntent.amount / 100;

    // A retried confirm must not record the charge, or raise the job total,
    // a second time.
    const { data: existingPayment } = await supabase
      .from('booking_payments')
      .select('id')
      .eq('payment_intent_id', paymentIntentId)
      .maybeSingle();

    if (existingPayment) {
      return NextResponse.json({
        success: true,
        status: paymentIntent.status,
        alreadyRecorded: true,
        amount: paymentAmount,
      });
    }

    const { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('total_amount, paid_amount, payment_status, technician_notes')
      .eq('id', bookingId)
      .single();

    if (bookingError || !booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const { error: paymentRecordError } = await supabase
      .from('booking_payments')
      .insert({
        booking_id: bookingId,
        payment_intent_id: paymentIntentId,
        amount: paymentAmount,
        payment_type: 'additional',
        status: 'succeeded',
        payment_method: paymentIntent.payment_method_types?.[0] || 'card',
        notes: notes || null,
        performed_by: performedBy || null,
        performer_map_id: performerMapId || null,
      });

    if (paymentRecordError) {
      console.error('Error recording payment:', paymentRecordError);
    }

    const newTotalAmount = Number(booking.total_amount) + paymentAmount;
    // The customer has already paid this extra charge, so the paid total has to
    // rise with the job total or the job shows a balance that does not exist.
    const newPaidAmount = Number(booking.paid_amount || 0) + paymentAmount;
    const existingNotes = booking.technician_notes || '';
    const timestamp = new Date().toLocaleString();
    const updatedNotes = existingNotes 
      ? `${existingNotes}\n---\n[${timestamp}] Additional charge: $${paymentAmount.toFixed(2)}${notes ? ` - ${notes}` : ''}`
      : `[${timestamp}] Additional charge: $${paymentAmount.toFixed(2)}${notes ? ` - ${notes}` : ''}`;

    const { error: updateError } = await supabase
      .from('bookings')
      .update({ 
        total_amount: newTotalAmount,
        paid_amount: newPaidAmount,
        payment_status: newPaidAmount >= newTotalAmount ? 'paid' : booking.payment_status,
        technician_notes: updatedNotes,
      })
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
        action: 'PURCHASE',
        entity_type: 'payment',
        entity_id: bookingId,
        metadata: {
          payment_intent_id: paymentIntentId,
          amount: paymentAmount,
          payment_type: 'technician_additional_charge',
          notes: notes || '',
          new_total_amount: newTotalAmount,
        }
      });

    if (auditError) {
      console.error('Error logging audit:', auditError);
    }

    const { error: updateAuditError } = await supabase
      .from('audits')
      .insert({
        performed_by: performedBy || null,
        performer_map_id: performerMapId || null,
        action: 'UPDATE_BOOKING',
        entity_type: 'booking',
        entity_id: bookingId,
        metadata: {
          change_type: 'additional_charge',
          amount_added: paymentAmount,
          previous_total: Number(booking.total_amount),
          new_total: newTotalAmount,
          notes: notes || '',
        }
      });

    if (updateAuditError) {
      console.error('Error logging update audit:', updateAuditError);
    }

    return NextResponse.json({ 
      success: true, 
      status: paymentIntent.status,
      amount: paymentAmount,
      newTotalAmount,
    });
  } catch (err: unknown) {
    console.error('Technician payment confirm error:', err);
    return NextResponse.json(
      { error: 'The payment could not be recorded. Please try again.' },
      { status: 500 }
    );
  }
}
