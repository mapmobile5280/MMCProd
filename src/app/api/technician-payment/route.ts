import { NextRequest, NextResponse } from 'next/server';
import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { createClient } from '@supabase/supabase-js';
import { fetchBookingWithRelations } from '@/lib/booking-relations';
import { requireStaff } from '@/lib/api-auth';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function POST(request: NextRequest) {
  // Only a signed-in staff member may start a charge on a job.
  const auth = await requireStaff(request, { roles: ['admin', 'technician'] });
  if ('response' in auth) return auth.response;

  if (!stripe) {
    return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });
  }

  const gatewayBlocked = stripeGatewayBlocked();
  if (gatewayBlocked) {
    return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
  }

  try {
    const { bookingId, amount, notes, performedBy, performerMapId } = await request.json();

    if (!bookingId || !amount) {
      return NextResponse.json({ error: 'Booking ID and amount required' }, { status: 400 });
    }

    const amountCents = Math.round(Number(amount) * 100);
    if (amountCents < 50) {
      return NextResponse.json({ error: 'Minimum payment amount is $0.50' }, { status: 400 });
    }

    // Embeds fail here: bookings has no foreign keys for PostgREST to follow.
    const { booking, error: bookingError } = await fetchBookingWithRelations(supabase, bookingId);

    if (bookingError || !booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: 'usd',
      automatic_payment_methods: { enabled: true },
      metadata: {
        type: 'technician_additional_charge',
        booking_id: bookingId,
        service_name: booking.service?.name || 'Service',
        customer_name: booking.user?.full_name || 'Customer',
        notes: notes || '',
        performed_by: performedBy || '',
      },
    });

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      amount: amountCents / 100,
      booking: {
        id: booking.id,
        serviceName: booking.service?.name || 'Service',
        customerName: booking.user?.full_name || 'Customer',
        customerEmail: booking.user?.email || '',
        totalAmount: Number(booking.total_amount),
      },
    });
  } catch (err: unknown) {
    // Stripe's own message is written for developers; the technician gets a
    // plain sentence and the detail goes to the log.
    console.error('Technician Payment Intent Error:', err);
    return NextResponse.json(
      { error: 'The card charge could not be started. Please try again.' },
      { status: 500 }
    );
  }
}
