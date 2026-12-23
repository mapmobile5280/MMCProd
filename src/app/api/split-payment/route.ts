import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { stripe, stripeGatewayBlocked } from '@/lib/stripe';

/**
 * One attempt per booking and amount inside a minute: a retried request reuses
 * the first intent instead of making a second one.
 */
function createIntent(params: Stripe.PaymentIntentCreateParams) {
  if (!stripe) throw new Error('Stripe is not configured');
  const meta = params.metadata || {};
  // payment_number keeps two equal card legs in the same minute from reusing
  // the same idempotency key and getting the first (already paid) intent back.
  const scope = [
    meta.booking_id || 'no-booking',
    meta.payment_plan || meta.type || 'charge',
    meta.payment_number || '1',
  ].join('-');
  return stripe.paymentIntents.create(params, {
    idempotencyKey: `pi-${scope}-${params.amount}-${Math.floor(Date.now() / 60000)}`,
  });
}
import { createClient } from '@supabase/supabase-js';
import { fetchBookingWithRelations } from '@/lib/booking-relations';
import { billablePaidAmount, round2, type LedgerRow } from '@/lib/payment-plans';
import { resolvePromo } from '@/lib/promo';
import { recordStoreCreditTender } from '@/lib/payment-settlement';
import { callerKey, isSameOrigin } from '@/lib/request-guard';
import { checkRateLimit } from '@/lib/rate-limit';
import { isFreshBooking, isLegacyBooking, verifyBookingToken } from '@/lib/booking-access';
import { getServerUser } from '@/lib/supabase-server';
import { incompleteProfileResponse } from '@/lib/require-profile';

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;

/**
 * Booking access is the owner's session or a signed token from the booking
 * link. Bookings created before tokenised links keep working without one.
 */
async function canAccessBooking(
  booking: Record<string, any>,
  token: string | null,
  // Reading a booking's payments needs a token or the owner. The short
  // fresh-booking window is for the pay call only, not for reading.
  options: { allowFresh?: boolean } = {},
  userId: string | null = null
): Promise<boolean> {
  if (!booking?.id) return false;
  if (await verifyBookingToken(String(booking.id), token)) return true;

  if (booking.user_id && userId && String(booking.user_id) === String(userId)) return true;

  // Freshly created bookings: the customer is still on the checkout page the
  // booking flow redirected to, before any link with a token exists.
  if (options.allowFresh === false) return false;
  return isFreshBooking(booking.created_at) || isLegacyBooking(booking.created_at);
}

async function requestUserId(request: NextRequest): Promise<string | null> {
  const header = request.headers.get('authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer) {
      const { data, error } = await supabase.auth.getUser(bearer);
      if (!error && data?.user?.id) return data.user.id;
    }
  }
  const cookieUser = await getServerUser();
  return cookieUser?.id ?? null;
}

/** Shared gate for both handlers: same-site callers only, throttled per IP. */
async function guard(request: NextRequest): Promise<NextResponse | null> {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const limit = await checkRateLimit(`split-payment:${callerKey(request)}`, MAX_PER_WINDOW, WINDOW_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a moment and try again.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } }
    );
  }
  return null;
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const MIN_CHARGE_CENTS = 50;

export async function POST(request: NextRequest) {
  const blocked = await guard(request);
  if (blocked) return blocked;

  try {
    if (!stripe) {
      return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });
    }

    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked) {
      return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    }

    const body = await request.json();
    const { bookingId, amount, paymentNumber, promoCode } = body || {};
    const token =
      (typeof body?.token === 'string' && body.token) ||
      request.headers.get('x-booking-token');

    if (!bookingId || !amount) {
      return NextResponse.json({ error: 'Booking ID and amount required' }, { status: 400 });
    }

    const amountCents = Math.round(Number(amount) * 100);
    if (!Number.isFinite(amountCents) || amountCents < MIN_CHARGE_CENTS) {
      return NextResponse.json({ error: 'Minimum payment amount is $0.50' }, { status: 400 });
    }

    const { booking } = await fetchBookingWithRelations(supabase, bookingId);

    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    if (booking.status === 'cancelled' || booking.status === 'completed') {
      return NextResponse.json(
        { error: 'This booking is closed and cannot take a payment.' },
        { status: 400 }
      );
    }

    const userId = await requestUserId(request);
    if (!(await canAccessBooking(booking, token, {}, userId))) {
      return NextResponse.json(
        { error: 'This payment link is missing its access token.' },
        { status: 403 }
      );
    }

    // The booking owner still owes account details: no payments until they are
    // saved. Checked from the booking rather than the request, so a signed
    // payment link cannot dodge the gate. Guests (no owner) have no profile.
    if (booking.user_id) {
      const profileBlocked = await incompleteProfileResponse(String(booking.user_id));
      if (profileBlocked) return profileBlocked;
    }

    const { data: ledger, error: ledgerError } = await supabase
      .from('booking_payments')
      .select('amount, payment_type')
      .eq('booking_id', bookingId)
      .eq('status', 'succeeded');

    if (ledgerError) {
      console.error('Failed to read payment ledger:', ledgerError);
      return NextResponse.json({ error: 'Failed to read the payment ledger' }, { status: 500 });
    }

    const totalAmount = round2(Number(booking.total_amount) || 0);
    const paidAmount = round2(
      Math.min(totalAmount, billablePaidAmount(ledger as LedgerRow[]))
    );
    const remainingCents = Math.max(0, Math.round((totalAmount - paidAmount) * 100));

    if (remainingCents < MIN_CHARGE_CENTS) {
      return NextResponse.json({ error: 'Booking already fully paid' }, { status: 400 });
    }

    // Any number of partial payments is allowed, but the balance is a hard cap:
    // a payment can never take the booking past its total.
    if (amountCents > remainingCents) {
      return NextResponse.json(
        {
          error: `Payments cannot exceed the remaining balance of $${(remainingCents / 100).toFixed(2)}`,
          remainingAmount: remainingCents / 100,
        },
        { status: 400 }
      );
    }

    // Store credit can cover part or all of this payment. The total applied
    // stays the amount the customer chose; only the card part changes.
    let creditPromo: { id: string; code: string } | null = null;
    let creditApplied = 0;
    if (promoCode) {
      const promoResult = await resolvePromo(supabase, String(promoCode), {
        productSubtotal: amountCents / 100,
        userId: booking.user_id || null,
        email: booking.customer_email || null,
      });
      if (!promoResult.ok) {
        return NextResponse.json({ error: promoResult.error }, { status: 400 });
      }
      const source = String(promoResult.promo.source || '');
      if (!['store_credit', 'gift_card', 'service_credit'].includes(source)) {
        return NextResponse.json(
          { error: 'Only store credit can be used on a payment here.' },
          { status: 400 }
        );
      }
      creditPromo = { id: promoResult.promo.id, code: promoResult.promo.code };
      creditApplied = round2(Math.min(promoResult.discount, amountCents / 100));
    }
    const cardCents = Math.max(0, amountCents - Math.round(creditApplied * 100));
    if (cardCents > 0 && cardCents < MIN_CHARGE_CENTS) {
      return NextResponse.json(
        { error: 'After store credit, at least $0.50 must be paid by card.' },
        { status: 400 }
      );
    }
    const remainingAfterThis = round2((remainingCents - amountCents) / 100);

    if (cardCents <= 0 && creditPromo && creditApplied > 0) {
      const applied = await recordStoreCreditTender({
        bookingId,
        creditId: creditPromo.id,
        code: creditPromo.code,
        amount: creditApplied,
      });
      if (!applied.ok) {
        return NextResponse.json({ error: applied.error }, { status: 400 });
      }
      const { data: freshRows } = await supabase
        .from('booking_payments')
        .select('amount, payment_type')
        .eq('booking_id', bookingId)
        .eq('status', 'succeeded');
      const newPaid = round2(Math.min(totalAmount, billablePaidAmount((freshRows || []) as LedgerRow[])));
      const paymentStatus = newPaid + 0.001 >= totalAmount ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';
      await supabase
        .from('bookings')
        .update({
          paid_amount: newPaid,
          payment_status: paymentStatus,
          payment_method: 'store_credit',
          ...(paymentStatus === 'paid' ? { status: 'confirmed', expires_at: null } : {}),
        })
        .eq('id', bookingId);
      return NextResponse.json({
        paidByCredit: true,
        clientSecret: null,
        paymentIntentId: null,
        amount: 0,
        storeCredit: creditApplied,
        totalAmount,
        paidAmount: newPaid,
        remainingAmount: round2(totalAmount - newPaid),
        remainingAfterThis,
        serviceName: booking.service?.name || 'Service',
      });
    }

    const paymentAmount = cardCents / 100;
    const paymentIntent = await createIntent({
      amount: cardCents,
      currency: 'usd',
      automatic_payment_methods: { enabled: true },
      receipt_email: booking.customer_email || undefined,
      metadata: {
        type: 'split_payment',
        booking_id: bookingId,
        payment_number: String(paymentNumber || 1),
        service_name: booking.service?.name || 'Service',
        total_booking_amount: String(totalAmount),
        booking_amount: String(cardCents / 100),
        remaining_after_this: String(remainingAfterThis),
        ...(creditPromo && creditApplied > 0
          ? {
              store_credits: JSON.stringify([
                { id: creditPromo.id, code: creditPromo.code, amount: creditApplied },
              ]),
              store_credit_amount: String(creditApplied),
              store_credit_code: creditPromo.code,
              store_credit_id: creditPromo.id,
            }
          : {}),
      },
    });

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      amount: paymentAmount,
      storeCredit: creditApplied,
      totalAmount,
      paidAmount,
      remainingAmount: remainingCents / 100,
      remainingAfterThis,
      serviceName: booking.service?.name || 'Service',
    });
  } catch (err: unknown) {
    console.error('Split Payment Intent Error:', err);
    return NextResponse.json(
      { error: 'The card payment could not be started. Please try again.' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  const blocked = await guard(request);
  if (blocked) return blocked;

  try {
    const { searchParams } = new URL(request.url);
    const bookingId = searchParams.get('bookingId');
    const token = searchParams.get('token') || request.headers.get('x-booking-token');

    if (!bookingId) {
      return NextResponse.json({ error: 'Booking ID required' }, { status: 400 });
    }

    const { booking } = await fetchBookingWithRelations(supabase, bookingId);

    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const userId = await requestUserId(request);
    if (!(await canAccessBooking(booking, token, { allowFresh: false }, userId))) {
      return NextResponse.json(
        { error: 'This payment link is missing its access token.' },
        { status: 403 }
      );
    }

    const { data: payments, error: paymentsError } = await supabase
      .from('booking_payments')
      .select('*')
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: true });

    if (paymentsError) {
      console.error('Error fetching payments:', paymentsError);
    }

    const totalAmount = round2(Number(booking.total_amount) || 0);
    const paidAmount = round2(
      Math.min(
        totalAmount,
        billablePaidAmount(
          (payments || []).filter((row) => row.status === 'succeeded') as LedgerRow[]
        )
      )
    );

    const service = Array.isArray(booking.service) ? booking.service[0] : booking.service;

    return NextResponse.json({
      booking: {
        id: booking.id,
        totalAmount,
        paidAmount,
        remainingAmount: Math.max(0, round2(totalAmount - paidAmount)),
        paymentStatus: booking.payment_status,
        paymentMethod: booking.payment_method,
        serviceName: service?.name || 'Service',
      },
      payments: payments || [],
    });
  } catch (err: unknown) {
    console.error('Split payment read error:', err);
    return NextResponse.json(
      { error: 'The payment status could not be read. Please try again.' },
      { status: 500 }
    );
  }
}
