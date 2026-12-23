import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { stripe, stripeGatewayBlocked } from '@/lib/stripe';
import { createClient } from '@supabase/supabase-js';
import { fetchBookingWithRelations } from '@/lib/booking-relations';
import { ARRIVAL_FEE, billablePaidAmount, depositDue, round2, type LedgerRow, type PaymentPlan } from '@/lib/payment-plans';
import { canAccessBookingPayment } from '@/lib/booking-access';
import { getServerUser } from '@/lib/supabase-server';
import { findOrCreateStripeCustomer } from '@/lib/stripe-customer';
import { calculateOrderTax } from '@/lib/stripe-tax';
import { CARD_ON_FILE_POLICY_VERSION } from '@/lib/restocking-policy';
import { guardPaymentRequest } from '@/lib/payment-guard';
import { redeemBookingPromo, reserveBookingPromo, resolvePromo } from '@/lib/promo';
import { incompleteProfileResponse } from '@/lib/require-profile';
import { quoteShippingFee, type ShippingQuote, type ShippingRateRowLike } from '@/lib/shipping-rate-match';
import { findBookingSlotConflict } from '@/lib/availability-server';
import { recordStoreCreditTender } from '@/lib/payment-settlement';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const MIN_CHARGE_CENTS = 50;
const CHECKOUT_TTL_MS = 30 * 60 * 1000;

/** Card-on-file consent saved on the booking when it was created. */
function bookingCardConsent(metadata: unknown): boolean {
  const saved = (metadata || {}) as Record<string, unknown>;
  return saved.card_on_file_consent === true || saved.card_on_file_consent === 'true';
}

function bookingCardPolicyVersion(metadata: unknown): string | undefined {
  const saved = (metadata || {}) as Record<string, unknown>;
  return typeof saved.card_on_file_policy_version === 'string' && saved.card_on_file_policy_version
    ? saved.card_on_file_policy_version
    : undefined;
}

/**
 * Stripe metadata values stop at 500 characters. A long cart is dropped rather
 * than cut in half: a half-written JSON list fails to parse later and the order
 * is lost. The lines are already saved in booking_items.
 */
function cartItemsMetadata(items: CartLineInput[] | undefined) {
  const compact = JSON.stringify(
    (items || []).map((item) => ({ id: item.id, quantity: item.quantity ?? 1 }))
  );
  return compact.length <= 490 ? compact : '';
}

/**
 * One payment attempt per booking, plan and amount inside a minute. A retried
 * request reuses the first intent instead of making a second one, and a new
 * attempt a minute later gets a new key.
 */
function createIntent(params: Stripe.PaymentIntentCreateParams) {
  if (!stripe) throw new Error('Stripe is not configured');
  const meta = params.metadata || {};
  const scope = [meta.booking_id || 'no-booking', meta.payment_plan || meta.type || 'charge'].join('-');
  return stripe.paymentIntents.create(params, {
    idempotencyKey: `pi-${scope}-${params.amount}-${Math.floor(Date.now() / 60000)}`,
  });
}

type CartLineInput = {
  id: string;
  quantity?: number;
  isService?: boolean;
};

type InstallDetails = {
  serviceId?: string | null;
  vehicleId?: string | null;
  vehicle?: { year?: string | number; make?: string; model?: string } | null;
  requiresProgramming?: boolean;
  addressId?: string | null;
  bookingDate?: string | null;
  scheduledTime?: string | null;
  customerLegalName?: string;
  customerPreferredName?: string;
  addressType?: string;
  businessAuthorized?: boolean;
  techContactPhone?: string;
  guestEmail?: string;
  guestName?: string;
  shippingAddress?: Record<string, string> | null;
  cardOnFileConsent?: boolean;
  cardOnFileConsentText?: string;
  cardOnFilePolicyVersion?: string;
};

type BookingItemRow = {
  service_id?: string;
  product_id?: string;
  quantity: number;
  price: number;
};

function formatTimeWindow(time: string): string {
  const [start] = time.split('-').map((t) => t.trim());
  const hour = parseInt(start);
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const formattedHour = hour > 12 ? hour - 12 : hour === 0 ? 12 : hour;
  return `${formattedHour}:00 ${ampm} - ${formattedHour + 2}:00 ${ampm}`;
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function formatAddress(address?: Record<string, string> | null): string | null {
  if (!address) return null;
  const street = (address.street || '').trim();
  const city = (address.city || '').trim();
  const state = (address.state || '').trim();
  if (!street && !city) return null;
  return [street, [city, state].filter(Boolean).join(', ')].filter(Boolean).join(', ');
}

async function getRequestUser(request: NextRequest) {
  const header = request.headers.get('authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

const DEFAULT_WEIGHT_LBS = 2.5;
const MAX_PACKAGE_WEIGHT_LBS = 50;

/**
 * The rate row covering this address, priced with the shop's own formula.
 * Returns null when no active row covers the address — the caller must refuse
 * the order rather than shipping it for free.
 */
async function tableShippingQuote(input: {
  state?: string | null;
  zip?: string | null;
  weightLbs: number;
  residential: boolean;
}) {
  const { data, error } = await supabase
    .from('shipping_rates')
    .select('name, base_fee, per_lb_rate, residential_surcharge, co_retail_delivery_fee, states, zip_prefixes, is_default, priority')
    .eq('active', true);

  if (error) throw new Error(`shipping_rates lookup failed: ${error.message}`);

  return quoteShippingFee(
    data as ShippingRateRowLike[] | null,
    { state: input.state, zip: input.zip },
    { weightLbs: input.weightLbs, residential: input.residential }
  );
}

async function priceCart(cartItems: CartLineInput[]) {
  const productIds = Array.from(new Set(cartItems.filter((i) => !i.isService).map((i) => i.id)));
  const serviceIds = Array.from(new Set(cartItems.filter((i) => i.isService).map((i) => i.id)));

  const [productsRes, servicesRes] = await Promise.all([
    productIds.length
      ? supabase
          .from('products')
          .select('id, name, price, weight_lbs, stock_quantity, is_digital')
          .in('id', productIds)
          .eq('active', true)
      : Promise.resolve({
          data: [] as {
            id: string;
            name: string;
            price: number;
            weight_lbs: number | null;
            stock_quantity: number | null;
            is_digital: boolean | null;
          }[],
          error: null,
        }),
    serviceIds.length
      ? supabase
          .from('services')
          .select('id, name, base_price')
          .in('id', serviceIds)
          .eq('active', true)
      : Promise.resolve({ data: [] as { id: string; name: string; base_price: number }[], error: null }),
  ]);

  if (productsRes.error || servicesRes.error) {
    return { error: 'Failed to load product pricing' as const };
  }

  const products = productsRes.data || [];
  const services = servicesRes.data || [];
  const bookingItems: BookingItemRow[] = [];
  const summary: string[] = [];
  let subtotal = 0;
  let productSubtotal = 0;
  // Billable shipping weight, computed exactly the way /api/shipping/rates
  // does, so both quote the same parcel.
  let shippingWeightLbs = 0;

  for (const line of cartItems) {
    const quantity = Math.max(1, Math.floor(Number(line.quantity) || 1));

    if (line.isService) {
      const service = services.find((s) => s.id === line.id);
      if (!service) {
        return { error: 'One of the installation packages is no longer available' as const };
      }
      const price = Number(service.base_price || 0);
      subtotal += price * quantity;
      bookingItems.push({ service_id: service.id, quantity, price });
      summary.push(`${service.name} x${quantity}`);
    } else {
      const product = products.find((p) => p.id === line.id);
      if (!product) {
        return { error: 'One of the products in your cart is no longer available' as const };
      }
      if (product.is_digital) {
        return { error: 'Digital products must be bought through the digital checkout' as const };
      }
      const stock = Number(product.stock_quantity ?? 0);
      if (stock < quantity) {
        return {
          error:
            stock <= 0
              ? `${product.name} is out of stock`
              : `Only ${stock} of ${product.name} left in stock`,
        } as const;
      }
      const price = Number(product.price || 0);
      subtotal += price * quantity;
      productSubtotal += price * quantity;

      const unitWeight = Number(product.weight_lbs) > 0
        ? Number(product.weight_lbs)
        : DEFAULT_WEIGHT_LBS;
      shippingWeightLbs += Math.min(MAX_PACKAGE_WEIGHT_LBS, unitWeight) * quantity;
      bookingItems.push({ product_id: product.id, quantity, price });
      summary.push(`${product.name} x${quantity}`);
    }
  }

  return {
    subtotal: round2(subtotal),
    productSubtotal: round2(productSubtotal),
    bookingItems,
    summary,
    shippingWeightLbs: round2(shippingWeightLbs),
  };
}

/**
 * What the payment ledger says was paid toward this booking. The ledger is the
 * source of truth; paid_amount on the booking can be stale during a race.
 */
async function ledgerPaidAmount(bookingId: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('booking_payments')
    .select('amount, payment_type')
    .eq('booking_id', bookingId)
    .eq('status', 'succeeded');
  if (error) {
    console.error('Failed to read the payment ledger:', error);
    return null;
  }
  return round2(Math.max(0, billablePaidAmount((data || []) as LedgerRow[])));
}

async function failAndCleanup(bookingId: string, message: string, status = 500) {
  // A failed checkout must not leave its promo reservation holding the code.
  await supabase.from('promo_redemptions').delete().eq('booking_id', bookingId);
  await supabase.from('bookings').delete().eq('id', bookingId);
  return NextResponse.json({ error: message }, { status });
}

type ArrivalFeeCharge = {
  bookingId: string;
  totalAmount: number;
  /** Order total stored on the booking when the card part differs (store credit). */
  bookingTotal?: number;
  paidAmount?: number;
  receiptEmail?: string | null;
  serviceName?: string | null;
  vehicleInfo?: string | null;
  locationInfo?: string | null;
  appointmentDate?: string | null;
  timeWindow?: string | null;
  guestEmail?: string | null;
  guestName?: string | null;
  userId?: string | null;
  customerId?: string | null;
  cardOnFileConsent?: boolean;
  cardOnFilePolicyVersion?: string;
};

/**
 * Charge the pay-on-arrival amount: the 30% down payment plus the flat arrival
 * fee, in one intent. The fee is never charged on its own and is never credited
 * toward the booking total, which stays due when the technician arrives.
 */
async function createArrivalIntent(charge: ArrivalFeeCharge) {
  if (!stripe) throw new Error('Stripe is not configured');

  const totalAmount = round2(charge.totalAmount);
  const paidAmount = round2(Number(charge.paidAmount || 0));
  const depositAmount = depositDue(totalAmount, paidAmount);
  const amountDue = round2(depositAmount + ARRIVAL_FEE);
  const remainingBalance = Math.max(0, round2(totalAmount - paidAmount - depositAmount));

  const paymentIntent = await createIntent({
    amount: Math.round(amountDue * 100),
    currency: 'usd',
    automatic_payment_methods: { enabled: true },
    ...(charge.customerId
      ? { customer: charge.customerId, setup_future_usage: 'off_session' as const }
      : {}),
    receipt_email: charge.receiptEmail || undefined,
    metadata: {
      type: 'arrival_fee',
      payment_plan: 'arrival',
      booking_id: charge.bookingId,
      deposit_cents: String(Math.round(depositAmount * 100)),
      arrival_fee_cents: String(Math.round(ARRIVAL_FEE * 100)),
      remaining_balance: String(remainingBalance),
      total_booking_amount: String(charge.bookingTotal ?? totalAmount),
      ...(charge.serviceName ? { service_name: charge.serviceName } : {}),
      ...(charge.vehicleInfo ? { vehicle: charge.vehicleInfo } : {}),
      ...(charge.locationInfo ? { location: charge.locationInfo } : {}),
      ...(charge.appointmentDate ? { appointment_date: charge.appointmentDate } : {}),
      ...(charge.timeWindow ? { time_window: charge.timeWindow } : {}),
      ...(charge.guestEmail ? { guest_email: charge.guestEmail } : {}),
      ...(charge.guestName ? { guest_name: charge.guestName } : {}),
      ...(charge.userId ? { user_id: charge.userId } : {}),
      ...(charge.cardOnFileConsent
        ? {
            card_on_file_consent: 'true',
            card_on_file_policy_version:
              charge.cardOnFilePolicyVersion || CARD_ON_FILE_POLICY_VERSION,
          }
        : {}),
    },
  });

  return {
    paymentIntent,
    amountDue,
    depositAmount,
    feeAmount: ARRIVAL_FEE,
    totalAmount,
    remainingBalance,
  };
}

export async function POST(request: NextRequest) {
  const blocked = await guardPaymentRequest(request, { bucket: 'create-payment-intent', limit: 30 });
  if (blocked) return blocked;

  try {
    if (!stripe) {
      return NextResponse.json(
        { error: 'Stripe is not configured. Please set STRIPE_SECRET_KEY.' },
        { status: 503 }
      );
    }

    const gatewayBlocked = stripeGatewayBlocked();
    if (gatewayBlocked) {
      return NextResponse.json({ error: gatewayBlocked }, { status: 503 });
    }

    const body = await request.json();
    const {
      bookingId,
      arrivalFeeOnly,
      cartItems,
      install,
      payOnArrival,
      paymentPlan,
      shippingService,
      partialAmount,
      promoCode,
      token,
    } = body as {
      bookingId?: string;
      arrivalFeeOnly?: boolean;
      cartItems?: CartLineInput[];
      /** Deliberately ignored: shipping is priced from the rate table below. */
      shippingFee?: number;
      install?: InstallDetails;
      payOnArrival?: boolean;
      paymentPlan?: PaymentPlan;
      shippingService?: string;
      /** Cart checkout only: charge this much now, leave the rest pending. */
      partialAmount?: number;
      /** Promo code typed in the cart; the discount is recalculated here. */
      promoCode?: string;
      /** Signed booking link token, when the caller is not the signed-in owner. */
      token?: string;
    };

    // `payOnArrival` used to mean "$10 now"; it now selects the 30% deposit.
    const plan: PaymentPlan =
      paymentPlan === 'deposit' || paymentPlan === 'arrival'
        ? paymentPlan
        : payOnArrival
          ? 'deposit'
          : 'full';

    const bearerUser = await getRequestUser(request);
    const user = bearerUser ?? (await getServerUser());
    const bookingToken =
      (typeof token === 'string' && token) || request.headers.get('x-booking-token');

    // An account still missing its name, phone or birthday cannot spend yet.
    if (user) {
      const blocked = await incompleteProfileResponse(user.id);
      if (blocked) return blocked;
    }

    const details: InstallDetails = install || {};
    const scheduledTime =
      details.scheduledTime && details.scheduledTime !== 'No Installation'
        ? details.scheduledTime
        : null;

    // ---------------------------------------------------------------------
    // Arrival convenience fee against an existing booking
    // ---------------------------------------------------------------------
    if (arrivalFeeOnly) {
      if (!bookingId) {
        return NextResponse.json({ error: 'Booking ID required for arrival fee' }, { status: 400 });
      }

      const { booking } = await fetchBookingWithRelations(supabase, bookingId);

      if (!booking) {
        return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
      }

      if (['cancelled', 'completed'].includes(String(booking.status))) {
        return NextResponse.json({ error: 'This booking is closed and cannot take a payment.' }, { status: 400 });
      }

      if (
        !(await canAccessBookingPayment({
          booking,
          userId: user?.id,
          token: bookingToken,
        }))
      ) {
        return NextResponse.json(
          { error: 'This payment link is missing its access token.' },
          { status: 403 }
        );
      }

      const arrivalLedgerPaid = await ledgerPaidAmount(booking.id);
      if (arrivalLedgerPaid === null) {
        return NextResponse.json({ error: 'Could not read the payment ledger' }, { status: 503 });
      }

      if (
        booking.payment_status === 'paid' ||
        arrivalLedgerPaid + 0.001 >= Number(booking.total_amount || 0)
      ) {
        return NextResponse.json({ error: 'Booking already paid' }, { status: 400 });
      }

      if (booking.arrival_fee_paid) {
        return NextResponse.json(
          { error: 'The arrival fee for this booking is already paid' },
          { status: 400 }
        );
      }

      if (booking.scheduled_time === 'No Installation') {
        return NextResponse.json(
          { error: 'Pay on arrival requires an installation appointment' },
          { status: 400 }
        );
      }

      const serviceName = booking.service?.name || 'Mobile Installation Service';
      const vehicleInfo = booking.vehicle
        ? `${booking.vehicle.year} ${booking.vehicle.make} ${booking.vehicle.model}`
        : 'Vehicle TBD';
      const stripeCustomer = await findOrCreateStripeCustomer({
        userId: booking.user_id,
        email: booking.customer_email,
        name: booking.customer_legal_name,
      });

      // 30% down plus the separate $10 arrival fee, charged together.
      const { paymentIntent, amountDue, depositAmount, feeAmount, totalAmount, remainingBalance } =
        await createArrivalIntent({
          bookingId,
          customerId: stripeCustomer?.id,
          totalAmount: Number(booking.total_amount || 0),
          paidAmount: arrivalLedgerPaid,
          receiptEmail:
            booking.customer_email || (booking.metadata as Record<string, string>)?.guest_email,
          serviceName,
          vehicleInfo,
          userId: booking.user_id,
          cardOnFileConsent: bookingCardConsent(booking.metadata),
          cardOnFilePolicyVersion: bookingCardPolicyVersion(booking.metadata),
        });

      return NextResponse.json({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        bookingId,
        amount: amountDue,
        depositAmount,
        arrivalFee: feeAmount,
        totalAmount,
        remainingBalance,
        serviceName,
      });
    }

    // ---------------------------------------------------------------------
    // Payment against an existing booking (book-now wizard, dashboard)
    // ---------------------------------------------------------------------
    if (bookingId) {
      const { booking } = await fetchBookingWithRelations(supabase, bookingId);

      if (!booking) {
        return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
      }

      if (['cancelled', 'completed'].includes(String(booking.status))) {
        return NextResponse.json({ error: 'This booking is closed and cannot take a payment.' }, { status: 400 });
      }

      if (
        !(await canAccessBookingPayment({
          booking,
          userId: user?.id,
          token: bookingToken,
        }))
      ) {
        return NextResponse.json(
          { error: 'This payment link is missing its access token.' },
          { status: 403 }
        );
      }

      if (booking.payment_status === 'paid') {
        return NextResponse.json({ error: 'Booking already paid' }, { status: 400 });
      }

      // Charge only what is still owed (split payments, arrival deposits and
      // earlier partial payments all count towards total_amount). The ledger,
      // not the booking's cached paid_amount, is the source of truth.
      const totalCents = Math.round(Number(booking.total_amount || 0) * 100);
      const ledgerPaid = await ledgerPaidAmount(booking.id);
      if (ledgerPaid === null) {
        return NextResponse.json({ error: 'Could not read the payment ledger' }, { status: 503 });
      }
      const paidCents = Math.round(Math.min(totalCents / 100, ledgerPaid) * 100);
      let bookingAmountCents = Math.max(0, totalCents - paidCents);

      // 30% down payment: charge only the down payment when it is still due.
      if (plan === 'deposit') {
        const depositCents = Math.round(depositDue(totalCents / 100, paidCents / 100) * 100);
        if (depositCents >= MIN_CHARGE_CENTS) {
          bookingAmountCents = depositCents;
        }
      }

      if (bookingAmountCents < MIN_CHARGE_CENTS) {
        return NextResponse.json(
          { error: 'This booking has no remaining balance to pay' },
          { status: 400 }
        );
      }

      // Store credit can pay down the balance. It is a tender, not a discount,
      // so the order total stays the same and the credit gets its own row.
      let balanceCredit: { id: string; code: string; source: string } | null = null;
      let balanceCreditAmount = 0;
      if (promoCode) {
        if (plan === 'arrival') {
          return NextResponse.json(
            { error: 'Store credit cannot be used for pay on arrival. Choose another payment option.' },
            { status: 400 }
          );
        }
        const promoResult = await resolvePromo(supabase, promoCode, {
          productSubtotal: bookingAmountCents / 100,
          userId: user?.id || booking.user_id || null,
          email: user?.email || booking.customer_email || null,
        });
        if (!promoResult.ok) {
          return NextResponse.json({ error: promoResult.error }, { status: 400 });
        }
        const source = String(promoResult.promo.source || '');
        if (!['store_credit', 'gift_card', 'service_credit'].includes(source)) {
          return NextResponse.json(
            { error: 'Promo codes are used at checkout. Only store credit can be used on a balance payment.' },
            { status: 400 }
          );
        }
        balanceCredit = { id: promoResult.promo.id, code: promoResult.promo.code, source };
        balanceCreditAmount = round2(Math.min(promoResult.discount, bookingAmountCents / 100));
      }
      const cardAmountCents = Math.max(0, bookingAmountCents - Math.round(balanceCreditAmount * 100));
      if (cardAmountCents > 0 && cardAmountCents < MIN_CHARGE_CENTS) {
        return NextResponse.json(
          { error: 'After store credit, at least $0.50 must be paid by card.' },
          { status: 400 }
        );
      }

      // Store credit covers the whole balance: record the tender and settle now.
      if (cardAmountCents <= 0 && balanceCredit && balanceCreditAmount > 0) {
        const applied = await recordStoreCreditTender({
          bookingId: booking.id,
          creditId: balanceCredit.id,
          code: balanceCredit.code,
          amount: balanceCreditAmount,
        });
        if (!applied.ok) {
          return NextResponse.json({ error: applied.error }, { status: 400 });
        }
        const { data: freshRows } = await supabase
          .from('booking_payments')
          .select('amount, payment_type')
          .eq('booking_id', booking.id)
          .eq('status', 'succeeded');
        const total = round2(Number(booking.total_amount || 0));
        const newPaid = round2(Math.min(total, billablePaidAmount((freshRows || []) as LedgerRow[])));
        const paymentStatus = newPaid + 0.001 >= total ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid';
        const scheduledDepositMet =
          booking.scheduled_time && booking.scheduled_time !== 'No Installation'
            ? newPaid + 0.001 >= depositDue(total, 0)
            : false;
        const confirmed = paymentStatus === 'paid' || scheduledDepositMet;
        await supabase
          .from('bookings')
          .update({
            paid_amount: newPaid,
            payment_status: paymentStatus,
            payment_method: 'store_credit',
            ...(confirmed ? { status: 'confirmed', expires_at: null } : {}),
          })
          .eq('id', booking.id);
        await redeemBookingPromo(supabase, booking.id);
        await supabase.from('audits').insert({
          action: 'PURCHASE',
          entity_type: 'booking',
          entity_id: booking.id,
          metadata: {
            amount: balanceCreditAmount,
            type: 'store_credit',
            promo_code: balanceCredit.code,
            total_amount: total,
          },
        });
        return NextResponse.json({
          paidByCredit: true,
          bookingId,
          amount: 0,
          storeCredit: balanceCreditAmount,
          cardAmount: 0,
          totalAmount: total,
          paidAmount: newPaid,
          remainingAmount: round2(Math.max(0, total - newPaid)),
          isFullyPaid: paymentStatus === 'paid',
        });
      }

      const serviceName = booking.service?.name || 'Mobile Installation Service';
      const vehicleInfo = booking.vehicle
        ? `${booking.vehicle.year} ${booking.vehicle.make} ${booking.vehicle.model}`
        : 'Vehicle TBD';
      const stripeCustomer = await findOrCreateStripeCustomer({
        userId: booking.user_id,
        email: booking.customer_email,
        name: booking.customer_legal_name,
      });
      const locationInfo = booking.address
        ? `${booking.address.street}, ${booking.address.city}`
        : 'Location TBD';
      const isNoInstall = booking.scheduled_time === 'No Installation';
      const appointmentDate = booking.booking_date ? formatDate(booking.booking_date) : 'Purchase Only';
      const timeWindow = isNoInstall
        ? 'Product Only'
        : booking.scheduled_time
          ? formatTimeWindow(booking.scheduled_time)
          : 'Time TBD';

      // Pay on arrival: the 30% down payment plus the separate $10 arrival fee
      // are charged together today. The fee is not credited toward the total.
      if (plan === 'arrival') {
        if (booking.arrival_fee_paid) {
          return NextResponse.json(
            { error: 'The arrival fee for this booking is already paid' },
            { status: 400 }
          );
        }

        if (isNoInstall) {
          return NextResponse.json(
            { error: 'Pay on arrival requires an installation appointment' },
            { status: 400 }
          );
        }

        // 30% down plus the separate convenience fee; the rest is still owed.
        const email =
          booking.customer_email || (booking.metadata as Record<string, string>)?.guest_email;
        const {
          paymentIntent: arrivalIntent,
          amountDue,
          depositAmount,
          feeAmount,
          totalAmount,
          remainingBalance,
        } =
          await createArrivalIntent({
            bookingId,
            customerId: stripeCustomer?.id,
            totalAmount: totalCents / 100,
            paidAmount: paidCents / 100,
            receiptEmail: email,
            serviceName,
            vehicleInfo,
            locationInfo,
            appointmentDate,
            timeWindow,
            guestEmail: email,
            guestName: booking.customer_legal_name,
            userId: booking.user_id,
            cardOnFileConsent: bookingCardConsent(booking.metadata),
            cardOnFilePolicyVersion: bookingCardPolicyVersion(booking.metadata),
          });

        return NextResponse.json({
          clientSecret: arrivalIntent.client_secret,
          paymentIntentId: arrivalIntent.id,
          bookingId,
          amount: amountDue,
          depositAmount,
          arrivalFee: feeAmount,
          totalAmount,
          remainingBalance,
          serviceName,
          vehicleInfo,
          locationInfo,
          appointmentDate,
          timeWindow,
        });
      }

      const paymentIntent = await createIntent({
        amount: cardAmountCents,
        currency: 'usd',
        automatic_payment_methods: { enabled: true },
        ...(stripeCustomer
          ? { customer: stripeCustomer.id, setup_future_usage: 'off_session' as const }
          : {}),
        receipt_email: booking.customer_email || (booking.metadata as Record<string, string>)?.guest_email || undefined,
        metadata: {
          type: plan === 'deposit' ? 'deposit' : isNoInstall ? 'cart_purchase' : 'booking',
          payment_plan: plan,
          booking_id: bookingId,
          ...(balanceCredit && balanceCreditAmount > 0
            ? {
                store_credits: JSON.stringify([
                  { id: balanceCredit.id, code: balanceCredit.code, amount: balanceCreditAmount },
                ]),
                store_credit_amount: String(balanceCreditAmount),
                store_credit_code: balanceCredit.code,
                store_credit_id: balanceCredit.id,
              }
            : {}),
          service_name: serviceName,
          vehicle: vehicleInfo,
          location: locationInfo,
          appointment_date: appointmentDate,
          time_window: timeWindow,
          is_no_install: String(isNoInstall),
          booking_amount: String(cardAmountCents / 100),
          remaining_balance: String(
            round2(Math.max(0, (totalCents - paidCents - bookingAmountCents) / 100))
          ),
          guest_email: booking.customer_email || '',
          guest_name: booking.customer_legal_name || '',
          user_id: booking.user_id || '',
          card_on_file_consent: String(bookingCardConsent(booking.metadata)),
          card_on_file_policy_version:
            bookingCardPolicyVersion(booking.metadata) || CARD_ON_FILE_POLICY_VERSION,
        },
      });

      return NextResponse.json({
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        bookingId,
        amount: cardAmountCents / 100,
        cardAmount: cardAmountCents / 100,
        storeCredit: balanceCreditAmount,
        totalAmount: bookingAmountCents / 100,
        serviceName,
        vehicleInfo,
        locationInfo,
        appointmentDate,
        timeWindow,
      });
    }

    // ---------------------------------------------------------------------
    // New order (cart checkout / product purchase or cart + installation)
    // ---------------------------------------------------------------------
    if (cartItems && cartItems.length > 0) {
      // Installation scheduling needs an account for the service record,
      // technician contact and warranty. Cash-in-person installs are booked
      // with the team directly, not through this guest checkout API.
      if (scheduledTime && !user) {
        return NextResponse.json(
          {
            error:
              'Installation checkout requires an account. Cash-in-person installations must be booked directly with our team.',
          },
          { status: 403 }
        );
      }

      if (scheduledTime && !details.cardOnFileConsent) {
        return NextResponse.json(
          {
            error:
              'Card-on-file authorization is required for installation so the agreed $20 late-cancellation fee can be collected.',
          },
          { status: 400 }
        );
      }

      // Re-check the slot on the server before holding money. The browser quote
      // can be stale when another customer booked the same time first.
      if (scheduledTime) {
        if (!details.bookingDate || Number.isNaN(Date.parse(details.bookingDate))) {
          return NextResponse.json(
            { error: 'Choose an appointment date and time.' },
            { status: 400 }
          );
        }
        const slotCheck = await findBookingSlotConflict(supabase, {
          bookingDate: details.bookingDate,
          scheduledTime,
        });
        if (slotCheck.error) {
          return NextResponse.json({ error: slotCheck.error }, { status: 503 });
        }
        if (slotCheck.conflict) {
          return NextResponse.json(
            {
              code: 'SLOT_UNAVAILABLE',
              error: 'That time slot is no longer available. Please choose another time.',
            },
            { status: 409 }
          );
        }
      }

      const priced = await priceCart(cartItems);
      if ('error' in priced) {
        return NextResponse.json({ error: priced.error }, { status: 400 });
      }

      // A promo code is re-checked against the database subtotal, never the
      // subtotal the browser sent, so a tampered cart cannot inflate a discount.
      let promo: { id: string; code: string; source: string } | null = null;
      let promoDiscount = 0;
      let requestedStoreCredit = 0;

      if (promoCode) {
        const promoResult = await resolvePromo(supabase, promoCode, {
          productSubtotal: priced.productSubtotal,
          userId: user?.id || null,
          email: user?.email || details.guestEmail || null,
        });

        if (!promoResult.ok) {
          return NextResponse.json({ error: promoResult.error }, { status: 400 });
        }

        const source = String(promoResult.promo.source || '');
        promo = { id: promoResult.promo.id, code: promoResult.promo.code, source };
        // Store credit, gift cards and service credits are tenders, not
        // discounts. The order keeps its full total and the credit is recorded
        // as its own ledger row beside the card charge.
        if (['store_credit', 'gift_card', 'service_credit'].includes(source)) {
          requestedStoreCredit = promoResult.discount;
        } else {
          promoDiscount = promoResult.discount;
        }
      }

      // Shipping is priced here, from the rate table and the delivery address.
      // The shippingFee the browser sent is ignored, so a tampered request
      // cannot buy shipping for $0, and an address no active row covers is
      // refused instead of being counted as free delivery.
      let shipping = 0;
      if (!scheduledTime && priced.productSubtotal > 0) {
        let quote: ShippingQuote | null;
        try {
          quote = await tableShippingQuote({
            state: details.shippingAddress?.state,
            zip: details.shippingAddress?.zip_code || details.shippingAddress?.zip,
            weightLbs: priced.shippingWeightLbs || DEFAULT_WEIGHT_LBS,
            residential: details.addressType !== 'business',
          });
        } catch (error) {
          console.error('Shipping quote failed:', error);
          return NextResponse.json(
            { error: 'Delivery could not be priced right now — please try again.' },
            { status: 503 }
          );
        }

        if (!quote) {
          return NextResponse.json(
            {
              code: 'SHIPPING_UNAVAILABLE',
              error: 'We do not deliver to this address yet — choose another address or contact us.',
            },
            { status: 422 }
          );
        }

        shipping = quote.amount;
        // One line per checkout so the shop can see which row priced an order.
        console.info('Shipping priced from rate table', {
          row: quote.name,
          amount: quote.amount,
          weightLbs: priced.shippingWeightLbs,
          state: details.shippingAddress?.state,
          zip: details.shippingAddress?.zip_code || details.shippingAddress?.zip,
        });
      }

      // The discount is spread across product lines before tax, so sales tax is
      // charged on what the customer actually pays. Service lines keep their
      // full price: the discount never touches installation.
      const taxableProductTotal = priced.productSubtotal;
      const discountRatio =
        promoDiscount > 0 && taxableProductTotal > 0
          ? Math.min(1, promoDiscount / taxableProductTotal)
          : 0;

      // Tax is calculated server-side from the delivery address and Stripe's
      // active Colorado registrations, then included in the charged amount.
      const taxResult = await calculateOrderTax({
        lines: priced.bookingItems.map((item, index) => ({
          amount: round2(
            Number(item.price) * item.quantity * (item.product_id ? 1 - discountRatio : 1)
          ),
          quantity: item.quantity,
          reference: `${item.service_id ? 'service' : 'product'}-${index}-${item.service_id || item.product_id || 'item'}`,
        })),
        shipping,
        address: details.shippingAddress,
      });

      if (!taxResult.ok) {
        return NextResponse.json({ error: taxResult.error }, { status: 422 });
      }

      const taxAmount = taxResult.tax.taxAmount;
      const total = round2(Math.max(0, priced.subtotal - promoDiscount) + shipping + taxAmount);
      const storeCreditApplied = round2(Math.min(requestedStoreCredit, total));
      const cardTotal = round2(Math.max(0, total - storeCreditApplied));
      const promoValue = round2(promoDiscount + storeCreditApplied);

      if (Math.round(total * 100) < MIN_CHARGE_CENTS) {
        return NextResponse.json(
          { error: 'Order total must be at least $0.50' },
          { status: 400 }
        );
      }

      if (cardTotal > 0 && Math.round(cardTotal * 100) < MIN_CHARGE_CENTS) {
        return NextResponse.json(
          { error: 'After store credit, at least $0.50 must be paid by card.' },
          { status: 400 }
        );
      }

      const shippingAddress = formatAddress(details.shippingAddress);
      const stripeCustomer = await findOrCreateStripeCustomer({
        userId: user?.id,
        email: user?.email || details.guestEmail,
        name: details.customerLegalName || details.guestName,
      });

      const { data: booking, error: bookingError } = await supabase
        .from('bookings')
        .insert({
          user_id: user?.id ?? null,
          service_id: details.serviceId || null,
          vehicle_id: details.vehicleId || null,
          vehicle_year: details.vehicle?.year ? String(details.vehicle.year) : null,
          vehicle_make: details.vehicle?.make || null,
          vehicle_model: details.vehicle?.model || null,
          address_id: details.addressId || null,
          booking_date: scheduledTime ? details.bookingDate || new Date().toISOString() : null,
          scheduled_time: scheduledTime || 'No Installation',
          install_type: scheduledTime
            ? details.serviceId
              ? 'Mobile Installation'
              : 'Free Installation'
            : 'Product Only',
          customer_legal_name: details.customerLegalName || details.guestName || null,
          customer_preferred_name: details.customerPreferredName || null,
          customer_email: user?.email || details.guestEmail || null,
          address_type: details.addressType || 'residential',
          business_install_authorized: Boolean(details.businessAuthorized),
          tech_contact_phone: details.techContactPhone || null,
          service_address: shippingAddress,
          payment_method: plan === 'arrival' ? 'arrival' : plan === 'deposit' ? 'deposit' : 'now',
          total_amount: total,
          tax_amount: taxResult.tax.salesTax,
          fee_amount: taxResult.tax.retailDeliveryFee,
          // Bookings stay pending until the required payment is processed:
          // the full total, the 30% deposit, or the arrival fee.
          status: 'pending',
          payment_status: 'unpaid',
          expires_at: new Date(Date.now() + CHECKOUT_TTL_MS).toISOString(),
          metadata: {
            source: 'cart_checkout',
            cart_items: cartItems,
            product_summary: priced.summary.join(', ').slice(0, 500),
            subtotal: priced.subtotal,
            product_subtotal: priced.productSubtotal,
            promo_code: promo?.code || null,
            promo_id: promo?.id || null,
            promo_discount: promoValue,
            promo_source: promo?.source || null,
            store_credit_amount: storeCreditApplied,
            store_credit_code: storeCreditApplied > 0 ? promo?.code || null : null,
            store_credit_id: storeCreditApplied > 0 ? promo?.id || null : null,
            shipping_fee: shipping,
            tax_amount: taxAmount,
            tax_calculation_id: taxResult.tax.calculationId,
            retail_delivery_fee: taxResult.tax.retailDeliveryFee,
            shipping_service: shippingService || null,
            shipping_address: details.shippingAddress || null,
            is_free_install: Boolean(scheduledTime) && !details.serviceId,
            programming_required: Boolean(details.requiresProgramming),
            vehicle: details.vehicle || null,
            guest_checkout: !user,
            guest_email: details.guestEmail || null,
            guest_name: details.guestName || null,
            stripe_customer_id: stripeCustomer?.id || null,
            card_on_file_consent: Boolean(scheduledTime && details.cardOnFileConsent),
            card_on_file_consent_at: scheduledTime && details.cardOnFileConsent ? new Date().toISOString() : null,
            card_on_file_policy_version: details.cardOnFilePolicyVersion || CARD_ON_FILE_POLICY_VERSION,
            card_on_file_consent_text: details.cardOnFileConsentText || null,
          },
        })
        .select()
        .single();

      if (bookingError || !booking) {
        console.error('Failed to create booking:', bookingError);
        return NextResponse.json({ error: 'Failed to create your order. Please try again.' }, { status: 500 });
      }

      // Hold the code for this checkout. The reservation expires with the
      // booking, so an abandoned cart frees it again instead of burning it.
      if (promo) {
        await reserveBookingPromo(supabase, {
          promoId: promo.id,
          bookingId: booking.id,
          userId: user?.id || null,
          email: user?.email || details.guestEmail || null,
          discount: promoValue,
          expiresAt:
            booking.expires_at || new Date(Date.now() + CHECKOUT_TTL_MS).toISOString(),
        });
      }

      const { error: itemsError } = await supabase.from('booking_items').insert(
        priced.bookingItems.map((item) => ({ ...item, booking_id: booking.id }))
      );
      if (itemsError) {
        console.error('Failed to create booking items:', itemsError);
      }

      // Store credit covers the whole order: no card charge, but the same
      // order and ledger record are still written.
      if (plan === 'full' && cardTotal <= 0 && partialAmount === undefined) {
        if (!promo || storeCreditApplied <= 0) {
          return failAndCleanup(booking.id, 'The store credit payment could not be recorded. Please try again.', 400);
        }
        const applied = await recordStoreCreditTender({
          bookingId: booking.id,
          creditId: promo.id,
          code: promo.code,
          amount: storeCreditApplied,
        });
        if (!applied.ok) {
          console.error('Failed to record store credit payment:', applied.error);
          return failAndCleanup(booking.id, 'The store credit payment could not be recorded. Please try again.', 500);
        }

        await redeemBookingPromo(supabase, booking.id);
        await supabase
          .from('bookings')
          .update({
            paid_amount: storeCreditApplied,
            payment_status: 'paid',
            status: 'confirmed',
            payment_method: 'store_credit',
            expires_at: null,
          })
          .eq('id', booking.id);

        await supabase.from('audits').insert({
          action: 'PURCHASE',
          entity_type: 'booking',
          entity_id: booking.id,
          metadata: {
            amount: storeCreditApplied,
            type: 'store_credit',
            promo_code: promo?.code || null,
            total_amount: total,
            customer_number: null,
          },
        });

        return NextResponse.json({
          paidByCredit: true,
          bookingId: booking.id,
          amount: 0,
          storeCredit: storeCreditApplied,
          totalAmount: total,
          subtotal: priced.subtotal,
          discount: 0,
          shippingFee: shipping,
        });
      }

      // Split payment: any amount up to what this plan charges today is taken
      // now and the booking stays pending. A full payment can be divided across
      // several charges, and so can the 30% down payment: once the deposit is
      // covered, the scheduled job is confirmed.
      const totalCents = Math.round(cardTotal * 100);
      const depositCents = Math.round(depositDue(cardTotal) * 100);
      const splitCapCents = plan === 'deposit' ? depositCents : totalCents;
      const requestedCents = Math.round(Number(partialAmount) * 100);
      const wantsSplit =
        partialAmount !== undefined &&
        plan !== 'arrival' &&
        Number.isFinite(requestedCents) &&
        requestedCents < splitCapCents;

      if (partialAmount !== undefined && plan !== 'arrival') {
        if (!Number.isFinite(requestedCents) || requestedCents < MIN_CHARGE_CENTS) {
          return failAndCleanup(booking.id, 'Partial payments must be at least $0.50', 400);
        }

        if (requestedCents > splitCapCents) {
          return failAndCleanup(
            booking.id,
            `Payments cannot exceed ${plan === 'deposit' ? 'the 30% down payment' : 'the order total'} of $${(splitCapCents / 100).toFixed(2)}`,
            400
          );
        }

        // A product-only order paid in parts needs a profile so the balance can
        // be tracked; scheduled installations already require an account.
        if (!scheduledTime && !user) {
          return failAndCleanup(
            booking.id,
            'Paying a product order in parts requires an account. Please sign in, or create a profile in checkout.',
            403
          );
        }
      }

      if (wantsSplit) {
        const remainingBalance = round2((totalCents - requestedCents) / 100);
        const paymentIntent = await createIntent({
          amount: requestedCents,
          currency: 'usd',
          automatic_payment_methods: { enabled: true },
          ...(stripeCustomer
            ? { customer: stripeCustomer.id, setup_future_usage: 'off_session' as const }
            : {}),
          receipt_email: user?.email || details.guestEmail || undefined,
          metadata: {
            type: 'split_payment',
            payment_plan: plan,
            booking_id: booking.id,
            items_count: String(cartItems.length),
            cart_items: cartItemsMetadata(cartItems),
            product_summary: priced.summary.join(', ').slice(0, 500),
            shipping_fee: String(shipping),
            tax_amount: String(taxAmount),
            tax_calculation_id: taxResult.tax.calculationId,
            retail_delivery_fee: String(taxResult.tax.retailDeliveryFee),
            shipping_service: shippingService || '',
            card_on_file_consent: String(Boolean(details.cardOnFileConsent)),
            card_on_file_policy_version: details.cardOnFilePolicyVersion || CARD_ON_FILE_POLICY_VERSION,
            booking_amount: String(requestedCents / 100),
            total_booking_amount: String(total),
            promo_code: promo?.code || '',
            promo_id: promo?.id || '',
            promo_source: promo?.source || '',
            promo_discount: String(promoValue),
            store_credit_amount: String(storeCreditApplied),
            store_credit_code: storeCreditApplied > 0 ? promo?.code || '' : '',
            store_credit_id: storeCreditApplied > 0 ? promo?.id || '' : '',
            remaining_after_this: String(remainingBalance),
            guest_email: details.guestEmail || '',
            guest_name: details.guestName || '',
            guest_checkout: String(!user),
            user_id: user?.id || '',
            payment_number: '1',
          },
        });

        return NextResponse.json({
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
          bookingId: booking.id,
          amount: requestedCents / 100,
          totalAmount: total,
          remainingAmount: remainingBalance,
          subtotal: priced.subtotal,
          discount: promoDiscount,
          shippingFee: shipping,
        });
      }

      // Pay on arrival: the 30% down payment plus the separate $10 arrival fee
      // are due today. The fee is not credited toward the total.
      if (plan === 'arrival') {
        if (!scheduledTime) {
          return failAndCleanup(
            booking.id,
            'Pay on arrival requires an installation appointment',
            400
          );
        }

        const { paymentIntent, amountDue, depositAmount, feeAmount, remainingBalance } =
          await createArrivalIntent({
            bookingId: booking.id,
            customerId: stripeCustomer?.id,
            totalAmount: cardTotal,
            bookingTotal: total,
            receiptEmail: user?.email || details.guestEmail,
            guestEmail: details.guestEmail,
            guestName: details.guestName,
            userId: user?.id,
            cardOnFileConsent: Boolean(scheduledTime && details.cardOnFileConsent),
            cardOnFilePolicyVersion: details.cardOnFilePolicyVersion,
          });

        return NextResponse.json({
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
          bookingId: booking.id,
          amount: amountDue,
          depositAmount,
          arrivalFee: feeAmount,
          totalAmount: total,
          remainingBalance,
          subtotal: priced.subtotal,
          shippingFee: shipping,
        });
      }

      try {
        if (plan === 'deposit') {
          if (!scheduledTime) {
            return failAndCleanup(
              booking.id,
              'A 30% down payment requires a scheduled installation appointment',
              400
            );
          }

          const depositAmount = depositDue(cardTotal);
          const remainingBalance = Math.max(0, round2(cardTotal - depositAmount));
          const paymentIntent = await createIntent({
            amount: Math.round(depositAmount * 100),
            currency: 'usd',
            automatic_payment_methods: { enabled: true },
            ...(stripeCustomer
              ? { customer: stripeCustomer.id, setup_future_usage: 'off_session' as const }
              : {}),
            receipt_email: user?.email || details.guestEmail || undefined,
            metadata: {
              type: 'deposit',
              payment_plan: 'deposit',
              booking_id: booking.id,
              vehicle: 'Vehicle TBD',
              booking_amount: String(depositAmount),
              remaining_balance: String(remainingBalance),
              total_booking_amount: String(total),
              promo_code: promo?.code || '',
              promo_id: promo?.id || '',
              promo_source: promo?.source || '',
              promo_discount: String(promoValue),
              store_credit_amount: String(storeCreditApplied),
              store_credit_code: storeCreditApplied > 0 ? promo?.code || '' : '',
              store_credit_id: storeCreditApplied > 0 ? promo?.id || '' : '',
              card_on_file_consent: String(Boolean(details.cardOnFileConsent)),
              card_on_file_policy_version: details.cardOnFilePolicyVersion || CARD_ON_FILE_POLICY_VERSION,
              tax_amount: String(taxAmount),
              tax_calculation_id: taxResult.tax.calculationId,
              retail_delivery_fee: String(taxResult.tax.retailDeliveryFee),
              guest_email: details.guestEmail || '',
              user_id: user?.id || '',
            },
          });

          return NextResponse.json({
            clientSecret: paymentIntent.client_secret,
            paymentIntentId: paymentIntent.id,
            bookingId: booking.id,
            amount: depositAmount,
            totalAmount: total,
            remainingBalance,
          });
        }

        const paymentIntent = await createIntent({
          amount: Math.round(cardTotal * 100),
          currency: 'usd',
          automatic_payment_methods: { enabled: true },
          ...(stripeCustomer
            ? { customer: stripeCustomer.id, setup_future_usage: 'off_session' as const }
            : {}),
          receipt_email: user?.email || details.guestEmail || undefined,
          metadata: {
            type: scheduledTime ? 'cart_with_install' : 'cart_purchase',
            booking_id: booking.id,
            items_count: String(cartItems.length),
            cart_items: cartItemsMetadata(cartItems),
            product_summary: priced.summary.join(', ').slice(0, 500),
            shipping_fee: String(shipping),
            tax_amount: String(taxAmount),
            tax_calculation_id: taxResult.tax.calculationId,
            retail_delivery_fee: String(taxResult.tax.retailDeliveryFee),
            shipping_service: shippingService || '',
            shipping_address: shippingAddress || '',
            booking_amount: String(cardTotal),
            total_booking_amount: String(total),
            promo_code: promo?.code || '',
            promo_id: promo?.id || '',
            promo_source: promo?.source || '',
            promo_discount: String(promoValue),
            store_credit_amount: String(storeCreditApplied),
            store_credit_code: storeCreditApplied > 0 ? promo?.code || '' : '',
            store_credit_id: storeCreditApplied > 0 ? promo?.id || '' : '',
            guest_email: details.guestEmail || '',
            guest_name: details.guestName || '',
            guest_checkout: String(!user),
            user_id: user?.id || '',
            service_id: details.serviceId || '',
            vehicle_id: details.vehicleId || '',
            address_id: details.addressId || '',
            booking_date: details.bookingDate || '',
            scheduled_time: scheduledTime || '',
            card_on_file_consent: String(Boolean(details.cardOnFileConsent)),
            card_on_file_policy_version: details.cardOnFilePolicyVersion || CARD_ON_FILE_POLICY_VERSION,
            customer_legal_name: details.customerLegalName || '',
            customer_preferred_name: details.customerPreferredName || '',
            address_type: details.addressType || '',
            business_install_authorized: String(Boolean(details.businessAuthorized)),
            tech_contact_phone: details.techContactPhone || '',
          },
        });

        return NextResponse.json({
          clientSecret: paymentIntent.client_secret,
          paymentIntentId: paymentIntent.id,
          bookingId: booking.id,
          amount: cardTotal,
          storeCredit: storeCreditApplied,
          subtotal: priced.subtotal,
          productSubtotal: priced.productSubtotal,
          promoCode: promo?.code || null,
          discount: promoDiscount,
          shippingFee: shipping,
          totalAmount: total,
        });
      } catch (err) {
        // Stripe's message is written for developers; the buyer gets one plain
        // sentence and the detail stays in the log.
        console.error('Failed to create payment intent:', err);
        return failAndCleanup(booking.id, 'The card payment could not be started. Please try again.', 503);
      }
    }

    if (body.amount) {
      return NextResponse.json(
        { error: 'Direct amount not allowed. Provide cartItems or bookingId.' },
        { status: 400 }
      );
    }

    return NextResponse.json({ error: 'Booking ID or cart items required' }, { status: 400 });
  } catch (err: unknown) {
    console.error('Payment Intent Error:', err);
    return NextResponse.json(
      { error: 'The card payment could not be started. Please try again.' },
      { status: 500 }
    );
  }
}
