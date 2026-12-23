import { NextRequest, NextResponse } from 'next/server';
import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { requireStaff } from '@/lib/api-auth';
import { settleTechnicianCharge } from '@/lib/payment-settlement';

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
        message: 'Payment not yet complete',
      });
    }

    const paymentAmount = paymentIntent.amount / 100;

    // A retried confirm or a racing webhook must not record the charge, or
    // raise the job total, a second time. The receipt row is the gate.
    const settlement = await settleTechnicianCharge({
      bookingId,
      paymentIntentId,
      amount: paymentAmount,
      notes: notes || null,
      performedBy,
      performerMapId: performerMapId || null,
    });

    if (!settlement.ok) {
      return NextResponse.json({ error: settlement.error }, { status: 400 });
    }

    if (settlement.alreadyRecorded) {
      return NextResponse.json({
        success: true,
        status: paymentIntent.status,
        alreadyRecorded: true,
        amount: paymentAmount,
        newTotalAmount: settlement.newTotalAmount,
      });
    }

    const { error: auditError } = await supabase.from('audits').insert({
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
        new_total_amount: settlement.newTotalAmount,
      },
    });

    if (auditError) {
      console.error('Error logging audit:', auditError);
    }

    const { error: updateAuditError } = await supabase.from('audits').insert({
      performed_by: performedBy || null,
      performer_map_id: performerMapId || null,
      action: 'UPDATE_BOOKING',
      entity_type: 'booking',
      entity_id: bookingId,
      metadata: {
        change_type: 'additional_charge',
        amount_added: paymentAmount,
        previous_total:
          Math.round((settlement.newTotalAmount - paymentAmount) * 100) / 100,
        new_total: settlement.newTotalAmount,
        notes: notes || '',
      },
    });

    if (updateAuditError) {
      console.error('Error logging update audit:', updateAuditError);
    }

    return NextResponse.json({
      success: true,
      status: paymentIntent.status,
      amount: paymentAmount,
      newTotalAmount: settlement.newTotalAmount,
    });
  } catch (err: unknown) {
    console.error('Technician payment confirm error:', err);
    return NextResponse.json(
      { error: 'The payment could not be recorded. Please try again.' },
      { status: 500 }
    );
  }
}
