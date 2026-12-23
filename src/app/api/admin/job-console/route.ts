import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { requireOperator } from "@/lib/admin-auth";
import { round2 } from "@/lib/payment-plans";
import { recomputeBookingBalance } from "@/lib/ledger";
import { writeJobConsoleAudit, type OperatorActor } from "@/lib/job-audit";
import { normalizePromoCode } from "@/lib/promo";
import { stripe, stripeGatewayBlocked } from "@/lib/stripe";
import {
  chargeRestockingFee,
  isLateChange,
  lateRescheduleMetadata,
  releaseCardHoldsForBooking,
} from "@/lib/card-on-file";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const BOOKING_LIST_COLUMNS =
  "id, customer_legal_name, customer_email, customer_number, booking_date, scheduled_time, status, payment_status, total_amount, paid_amount, install_type, assigned_tech_id, user_id, created_at, metadata";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type OpsEntry = { at: string; by: string; role: string; action: string; detail: string };

/** Older jobs kept operator actions inside booking metadata; keep showing them. */
function readLegacyOps(metadata: unknown): OpsEntry[] {
  const log = (metadata as Record<string, unknown> | null)?.ops_log;
  return Array.isArray(log) ? (log as OpsEntry[]) : [];
}

async function readAuditLog(bookingId: string, legacy: OpsEntry[]): Promise<OpsEntry[]> {
  const { data } = await supabase
    .from("audits")
    .select("id, performed_by, action, metadata, created_at")
    .eq("entity_type", "booking")
    .eq("entity_id", bookingId)
    .contains("metadata", { source: "job_console" })
    .order("created_at", { ascending: false })
    .limit(50);

  const rows = data || [];
  const performerIds = Array.from(new Set(rows.map((row) => row.performed_by).filter(Boolean)));
  const { data: performers } = performerIds.length
    ? await supabase.from("profiles").select("id, full_name, role").in("id", performerIds as string[])
    : { data: [] };
  const people = new Map((performers || []).map((person) => [person.id, person]));

  const entries: OpsEntry[] = rows.map((row) => {
    const meta = (row.metadata || {}) as Record<string, unknown>;
    const person = row.performed_by ? people.get(row.performed_by) : null;
    return {
      at: row.created_at,
      by: String(meta.operator_name || person?.full_name || meta.operator_email || "operator"),
      role: String(meta.operator_role || person?.role || "operator"),
      action: row.action || "Action",
      detail: String(meta.detail || ""),
    };
  });

  return [...entries, ...legacy]
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, 50);
}

export async function GET(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "job_console.view" });
  if (!auth.ok) return auth.response;

  const id = request.nextUrl.searchParams.get("id");
  const q = (request.nextUrl.searchParams.get("q") || "").trim();

  if (id) return detail(id);
  if (!q) return NextResponse.json({ results: [] });

  const like = `%${q}%`;
  const filters = [
    `customer_legal_name.ilike.${like}`,
    `customer_email.ilike.${like}`,
    `customer_number.ilike.${like}`,
    `service_address.ilike.${like}`,
    `vehicle_make.ilike.${like}`,
    `vehicle_model.ilike.${like}`,
  ];

  if (UUID.test(q)) filters.push(`id.eq.${q}`);

  // Phones live on the profile rather than the booking, so any profile matching
  // the term pulls in its jobs too. A number can belong to different people over
  // the years, which is why this widens the result set instead of picking one.
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, full_name, phone_number, customer_number")
    .or(`full_name.ilike.${like},phone_number.ilike.${like},customer_number.ilike.${like}`)
    .limit(50);

  const profileIds = (profiles || []).map((profile) => profile.id);
  if (profileIds.length > 0) filters.push(`user_id.in.(${profileIds.join(",")})`);

  const { data, error } = await supabase
    .from("bookings")
    .select(BOOKING_LIST_COLUMNS)
    .or(filters.join(","))
    .order("booking_date", { ascending: false, nullsFirst: false })
    .limit(30);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const techIds = Array.from(new Set((data || []).map((row) => row.assigned_tech_id).filter(Boolean)));
  const { data: techs } = techIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", techIds as string[])
    : { data: [] };
  const techName = new Map((techs || []).map((tech) => [tech.id, tech.full_name]));

  const matchedProfile = new Map((profiles || []).map((profile) => [profile.id, profile]));

  return NextResponse.json(
    {
      results: (data || []).map((booking) => ({
        ...booking,
        technician_name: booking.assigned_tech_id ? techName.get(booking.assigned_tech_id) || null : null,
        customer_phone: booking.user_id ? matchedProfile.get(booking.user_id)?.phone_number || null : null,
        match_reason: UUID.test(q) && booking.id === q ? "booking id" : "name, contact, phone or vehicle",
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

async function detail(bookingId: string) {
  const { data: booking, error } = await supabase
    .from("bookings")
    .select("*")
    .eq("id", bookingId)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!booking) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const [profileRes, vehicleRes, serviceRes, paymentsRes, techRes] = await Promise.all([
    booking.user_id
      ? supabase
          .from("profiles")
          .select("id, full_name, phone_number, customer_number, role")
          .eq("id", booking.user_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    booking.vehicle_id
      ? supabase.from("vehicles").select("*").eq("id", booking.vehicle_id).maybeSingle()
      : Promise.resolve({ data: null }),
    booking.service_id
      ? supabase.from("services").select("id, name, base_price").eq("id", booking.service_id).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from("booking_payments")
      .select("id, amount, payment_intent_id, payment_method, payment_type, performed_by, status, notes, created_at")
      .eq("booking_id", bookingId)
      .order("created_at", { ascending: false }),
    supabase.from("profiles").select("id, full_name").eq("role", "technician").order("full_name"),
  ]);

  const profile = profileRes.data;
  const phone = profile?.phone_number || booking.tech_contact_phone || null;

  // Everything this customer has ever had with us, matched on account, email or
  // phone — several different people can share a number across the years, so the
  // operator is shown every match rather than a guessed single identity.
  const historyFilters: string[] = [];
  if (booking.user_id) historyFilters.push(`user_id.eq.${booking.user_id}`);
  if (booking.customer_email) historyFilters.push(`customer_email.ilike.${booking.customer_email}`);
  if (phone) {
    const { data: phoneProfiles } = await supabase
      .from("profiles")
      .select("id")
      .ilike("phone_number", phone)
      .limit(25);
    const ids = (phoneProfiles || []).map((row) => row.id);
    if (ids.length) historyFilters.push(`user_id.in.(${ids.join(",")})`);
  }

  const { data: history } = historyFilters.length
    ? await supabase
        .from("bookings")
        .select("id, booking_date, scheduled_time, status, payment_status, total_amount, paid_amount, install_type, service_address, customer_legal_name, customer_email, user_id, metadata")
        .or(historyFilters.join(","))
        .order("booking_date", { ascending: false, nullsFirst: false })
        .limit(25)
    : { data: [] };

  const jobs = history || [];
  const paidJobs = jobs.filter((job) => job.payment_status === "paid");
  const lifetime = round2(
    jobs.reduce((sum, job) => sum + (job.payment_status === "paid" ? 0 : 0) + Number(job.paid_amount || 0), 0)
  );
  const dates = jobs.map((job) => job.booking_date).filter(Boolean).sort() as string[];

  const opsLog = await readAuditLog(booking.id, readLegacyOps(booking.metadata));
  const metadata = (booking.metadata || {}) as Record<string, unknown>;

  // Ledger rows only store the operator's user id in performed_by, which is what
  // the console used to print. Resolve those ids once so the column names a
  // person instead of a uuid.
  const paymentRows = paymentsRes.data || [];
  const payeeIds = Array.from(
    new Set(paymentRows.map((row) => row.performed_by).filter(Boolean))
  ) as string[];
  const { data: payees } = payeeIds.length
    ? await supabase.from("profiles").select("id, full_name, email").in("id", payeeIds)
    : { data: [] as Array<{ id: string; full_name: string | null; email: string | null }> };
  const payeeName = new Map(
    (payees || []).map((person) => [person.id, person.full_name || person.email || null])
  );

  return NextResponse.json(
    {
      job: {
        ...booking,
        technician_name: booking.assigned_tech_id
          ? (techRes.data || []).find((tech) => tech.id === booking.assigned_tech_id)?.full_name || null
          : null,
        customer_phone: phone,
        profile,
        vehicle: vehicleRes.data || null,
        service: serviceRes.data || null,
        salesman: metadata.salesman || null,
        sale_channel: metadata.sale_channel || null,
        sale_reference: metadata.sale_reference || null,
        is_cash_sale: metadata.sale_channel === "in_store_cash",
        ops_log: opsLog,
      },
      payments: paymentRows.map((row) => ({
        ...row,
        performed_by_name: row.performed_by ? payeeName.get(row.performed_by) || null : null,
      })),
      technicians: techRes.data || [],
      history: jobs,
      loyalty: {
        jobs: jobs.length,
        paidJobs: paidJobs.length,
        cancelled: jobs.filter((job) => job.status === "cancelled").length,
        lifetimeValue: lifetime,
        firstVisit: dates[0] || null,
        lastVisit: dates[dates.length - 1] || null,
        averageTicket: jobs.length ? round2(lifetime / jobs.length) : 0,
      },
      identityMatches: {
        byAccount: jobs.filter((job) => booking.user_id && job.user_id === booking.user_id).length,
        byEmail: jobs.filter((job) => job.customer_email && job.customer_email === booking.customer_email).length,
        byPhone: phone ? jobs.filter((job) => job.user_id && job.user_id !== booking.user_id).length : 0,
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "job_console.manage" });
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body?.action || !body?.bookingId) {
    return NextResponse.json({ error: "action and bookingId are required" }, { status: 400 });
  }

  const actionPermission =
    body.action === "refund"
      ? "job_console.refund"
      : body.action === "credit"
        ? "job_console.credit"
        : null;
  if (actionPermission && !auth.operator.permissions.includes(actionPermission)) {
    return NextResponse.json({ error: "This action needs a higher staff role" }, { status: 403 });
  }

  const { data: booking } = await supabase
    .from("bookings")
    .select("id, user_id, customer_email, total_amount, paid_amount, status, payment_status, scheduled_time, booking_date, metadata, customer_number, customer_legal_name")
    .eq("id", body.bookingId)
    .maybeSingle();

  if (!booking) return NextResponse.json({ error: "Job not found" }, { status: 404 });

  const by = auth.operator.email || auth.operator.id;
  const { data: operatorProfile } = await supabase
    .from("profiles")
    .select("full_name, map_id")
    .eq("id", auth.operator.id)
    .maybeSingle();
  const actor: OperatorActor = {
    id: auth.operator.id,
    email: by,
    role: auth.operator.role,
    name: operatorProfile?.full_name || by,
    mapId: operatorProfile?.map_id || null,
  };

  try {
    if (body.action === "manual_payment") {
      const amount = round2(Number(body.amount));
      if (!(amount > 0)) return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 });

      const method = ["cash", "card", "check", "other"].includes(body.method) ? body.method : "cash";
      const { error } = await supabase.from("booking_payments").insert({
        booking_id: booking.id,
        amount,
        payment_intent_id: `manual-${randomUUID()}`,
        payment_method: method,
        payment_type: "manual",
        // performed_by is a uuid (the operator); the salesman name is text.
        performed_by: auth.operator.id,
        performer_map_id: body.salesman ? String(body.salesman).slice(0, 120) : null,
        status: "succeeded",
        notes: [
          body.note ? String(body.note).slice(0, 200) : `Manual ${method} payment`,
          body.salesman ? `salesman ${String(body.salesman).slice(0, 80)}` : null,
          `by ${by}`,
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 300),
      });
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      const balance = await recomputeBookingBalance(booking.id);
      await writeJobConsoleAudit(booking.id, actor, {
        action: `Manual ${method} payment`,
        detail: `$${amount.toFixed(2)}${body.salesman ? ` · salesman ${body.salesman}` : ""}${body.note ? ` · ${body.note}` : ""}`,
        metadata: { amount, method, salesman: body.salesman || null, note: body.note || null },
      });

      return NextResponse.json({ ok: true, balance }, { headers: { "Cache-Control": "no-store" } });
    }

    if (body.action === "refund") {
      const amount = round2(Number(body.amount));
      if (!(amount > 0)) return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 });

      const { data: ledger } = await supabase
        .from("booking_payments")
        .select("amount, payment_intent_id, payment_method, payment_type")
        .eq("booking_id", booking.id)
        .eq("status", "succeeded");

      // Refunds are negative ledger rows, so the sum is what the job still holds.
      const collected = round2((ledger || []).reduce((sum, row) => sum + Number(row.amount || 0), 0));
      if (!(collected > 0)) {
        return NextResponse.json(
          { error: "Nothing has been collected on this job, so there is nothing to refund." },
          { status: 400 }
        );
      }
      if (amount > collected + 0.001) {
        return NextResponse.json(
          { error: `Refund cannot exceed the $${collected.toFixed(2)} collected on this job.` },
          { status: 400 }
        );
      }

      // Card money can only go back through the intent that captured it, and
      // only up to what Stripe still has refundable there.
      // Arrival fees share the deposit's PaymentIntent id with a `:arrival-fee`
      // suffix, which is not a valid Stripe intent id. Refund only real card
      // rows so Stripe is never asked to refund a fake reference.
      const cardPayments = (ledger || []).filter(
        (row) =>
          Number(row.amount) > 0 &&
          String(row.payment_intent_id || "").startsWith("pi_") &&
          !String(row.payment_intent_id || "").includes(":") &&
          row.payment_type !== "arrival_fee"
      );

      // A split sale holds two kinds of money, so the refund has to say which
      // one goes back. "auto" keeps the old behaviour: card first, then cash.
      const tender = ["auto", "card", "cash", "store_credit"].includes(body.tender)
        ? body.tender
        : "auto";

      // Cash can only go back if counter money was actually taken. Anything
      // that did not come from a Stripe intent (cash, check, a manual card row)
      // is money the store can hand back; Stripe refunds are not.
      // Store credit is a separate tender, not cash, so a cash refund must not
      // spend the store credit that was applied to the order.
      const counterMoney = (row: { payment_intent_id: string | null; payment_method?: string | null }) =>
        !String(row.payment_intent_id || "").startsWith("pi_") &&
        row.payment_method !== "store_credit";

      const cashCollected = round2(
        (ledger || [])
          .filter((row) => Number(row.amount) > 0 && counterMoney(row))
          .reduce((sum, row) => sum + Number(row.amount), 0)
      );
      const cashRefunded = round2(
        Math.abs(
          (ledger || [])
            .filter(
              (row) =>
                Number(row.amount) < 0 &&
                !String(row.payment_intent_id || "").startsWith("stripe-refund") &&
                row.payment_method !== "store_credit"
            )
            .reduce((sum, row) => sum + Number(row.amount), 0)
        )
      );
      const cashAvailable = round2(Math.max(0, cashCollected - cashRefunded));

      if (tender === "cash" && amount > cashAvailable + 0.001) {
        return NextResponse.json(
          {
            error: `Only $${cashAvailable.toFixed(2)} of this job was taken in cash, so a cash refund cannot be larger.`,
          },
          { status: 400 }
        );
      }
      if (tender === "card" && !cardPayments.length) {
        return NextResponse.json(
          { error: "This job has no card payment to refund. Use a cash refund for this one." },
          { status: 400 }
        );
      }

      // Card money can only be returned while Stripe still holds some. When a
      // job has several card payments, use the one with the most left rather
      // than the first one in the ledger.
      let paymentIntentId: string | null = null;
      let cardAvailable = 0;
      let totalAvailable = 0;

      // Cash and store-credit refunds never touch the gateway, so a server
      // without Stripe can still record them.
      if (!stripe && cardPayments.length && tender !== "cash" && tender !== "store_credit") {
        return NextResponse.json(
          { error: "Card money cannot be returned right now: Stripe is not configured." },
          { status: 503 }
        );
      }

      if (stripe && tender !== "cash" && tender !== "store_credit") {
        // Only a card refund needs the live gateway. Stop before any Stripe
        // read when the deployment is on a test key in production.
        const gatewayBlocked = stripeGatewayBlocked();
        if (gatewayBlocked) return NextResponse.json({ error: gatewayBlocked }, { status: 503 });

        const seen = new Set<string>();
        for (const row of cardPayments) {
          const intent = String(row.payment_intent_id);
          if (seen.has(intent)) continue;
          seen.add(intent);

          const captured = round2(
            cardPayments
              .filter((paid) => paid.payment_intent_id === intent)
              .reduce((sum, paid) => sum + Number(paid.amount || 0), 0)
          );
          const refunds = await stripe.refunds.list({ payment_intent: intent, limit: 100 });
          const alreadyRefunded =
            refunds.data
              .filter((refund) => refund.status === "succeeded" || refund.status === "pending")
              .reduce((sum, refund) => sum + refund.amount, 0) / 100;
          const available = round2(captured - alreadyRefunded);
          if (available <= 0.001) continue;

          totalAvailable = round2(totalAvailable + available);
          if (available > cardAvailable) {
            paymentIntentId = intent;
            cardAvailable = available;
          }
        }

        if (!paymentIntentId && cardPayments.length) {
          return NextResponse.json(
            { error: "The card payments on this job have already been refunded. Use a cash refund for the rest." },
            { status: 400 }
          );
        }

        if (paymentIntentId && amount > cardAvailable + 0.001) {
          return NextResponse.json(
            {
              error: `Refund cannot exceed the $${cardAvailable.toFixed(2)} still refundable on one card payment ($${totalAvailable.toFixed(2)} across the job). Use STORE CREDIT or a cash refund for the rest.`,
            },
            { status: 400 }
          );
        }
      }

      let refundedViaStripe = false;
      let stripeRefundId: string | null = null;
      let refundStatus: string | null = null;
      let creditCode: string | null = null;
      let creditId: string | null = null;

      if (tender === "store_credit") {
        // Refunding to store credit issues a one-use code with its own unique
        // id. The negative ledger row records the tender in the same ledger.
        creditCode = normalizePromoCode(`CREDIT-${randomUUID().slice(0, 6)}`);
        const endsAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
        const { data: promo, error: creditError } = await supabase
          .from("promo_codes")
          .insert({
            code: creditCode,
            kind: "fixed",
            value: amount,
            min_subtotal: 0,
            ends_at: endsAt,
            max_redemptions: 1,
            per_customer_limit: 1,
            active: true,
            customer_id: booking.user_id || null,
            email: booking.customer_email || null,
            source: "store_credit",
            note: String(body.reason || `Refund on job ${booking.id}`).slice(0, 200),
          })
          .select("id, code")
          .single();
        if (creditError || !promo) {
          return NextResponse.json(
            { error: creditError?.message || "The store credit code could not be issued." },
            { status: 400 }
          );
        }
        creditId = promo.id;
        creditCode = promo.code;
      }

      if (paymentIntentId && stripe) {
        const refund = await stripe.refunds.create(
          {
            payment_intent: paymentIntentId,
            amount: Math.round(amount * 100),
            metadata: { booking_id: booking.id, issued_by: by, reason: String(body.reason || "").slice(0, 200) },
          },
          {
            // A retried request must not refund the card twice. The same job and
            // amount inside ten minutes reuses the first refund.
            idempotencyKey: `job-refund-${booking.id}-${Math.round(amount * 100)}-${Math.floor(
              Date.now() / 600000
            )}`,
          }
        );
        stripeRefundId = refund.id;
        refundStatus = refund.status;
        refundedViaStripe = refund.status === "succeeded";
      }

      const { error } = await supabase.from("booking_payments").insert({
        booking_id: booking.id,
        amount: -amount,
        // Keyed by the Stripe refund or the credit code id so every refund
        // has its own traceable row and a retry cannot duplicate it.
        payment_intent_id: stripeRefundId
          ? `stripe-refund-${stripeRefundId}`
          : creditId
            ? `store-credit-refund-${creditId}`
            : `refund-${randomUUID()}`,
        payment_method: stripeRefundId ? "card" : creditId ? "store_credit" : "cash",
        payment_type: "refund",
        performed_by: auth.operator.id,
        // A pending refund only counts once Stripe says it succeeded.
        status: refundStatus && refundStatus !== "succeeded" ? "pending" : "succeeded",
        notes: [
          String(body.reason || "Refund issued from the job console").slice(0, 240),
          creditCode ? `store credit ${creditCode}` : null,
        ]
          .filter(Boolean)
          .join(" · ")
          .slice(0, 300),
      });
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      const balance = await recomputeBookingBalance(booking.id);
      const via = refundedViaStripe ? "stripe" : creditCode ? "store credit" : "cash";
      await writeJobConsoleAudit(booking.id, actor, {
        action: "Refund",
        detail: `$${amount.toFixed(2)} via ${via}${creditCode ? ` · ${creditCode}` : ""}${body.reason ? ` · ${body.reason}` : ""}`,
        metadata: {
          amount,
          via: refundedViaStripe ? "stripe" : creditCode ? "store_credit" : "cash",
          payment_intent_id: paymentIntentId,
          credit_id: creditId,
          credit_code: creditCode,
          collected_before: collected,
          reason: body.reason ? String(body.reason).slice(0, 200) : null,
        },
      });

      return NextResponse.json(
        {
          ok: true,
          refundedViaStripe,
          refundStatus,
          ...(creditCode ? { code: creditCode, creditCode } : {}),
          balance,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (body.action === "credit") {
      const amount = round2(Number(body.amount));
      if (!(amount > 0)) return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 });

      const code = normalizePromoCode(`CREDIT-${randomUUID().slice(0, 6)}`);
      const endsAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

      const { data: promo, error } = await supabase
        .from("promo_codes")
        .insert({
          code,
          kind: "fixed",
          value: amount,
          min_subtotal: 0,
          ends_at: endsAt,
          max_redemptions: 1,
          per_customer_limit: 1,
          active: true,
          customer_id: booking.user_id || null,
          email: booking.customer_email || null,
          source: body.mode === "gift_card" ? "gift_card" : "service_credit",
          note: String(body.reason || `Adjustment on job ${booking.id}`).slice(0, 200),
        })
        .select("id, code, value, ends_at")
        .single();

      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      await writeJobConsoleAudit(booking.id, actor, {
        action: body.mode === "gift_card" ? "Gift card issued" : "Credit code issued",
        detail: `${promo.code} for $${amount.toFixed(2)}${body.reason ? ` · ${body.reason}` : ""}`,
        metadata: {
          code: promo.code,
          credit_id: promo.id || null,
          amount,
          mode: body.mode === "gift_card" ? "gift_card" : "credit",
          reason: body.reason ? String(body.reason).slice(0, 200) : null,
        },
      });

      return NextResponse.json(
        { ok: true, code: promo.code, value: Number(promo.value), endsAt: promo.ends_at },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (body.action === "reschedule") {
      if (!booking.scheduled_time || booking.scheduled_time === "No Installation") {
        return NextResponse.json(
          { error: "This is a product-only order; there is no appointment to move." },
          { status: 400 }
        );
      }
      if (!["pending", "confirmed"].includes(String(booking.status))) {
        return NextResponse.json(
          { error: "Only pending or confirmed appointments can be rescheduled." },
          { status: 400 }
        );
      }

      const date = String(body.date || "");
      const time = String(body.time || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !time) {
        return NextResponse.json({ error: "A date and time window are required" }, { status: 400 });
      }

      // How much notice the change got is measured against the appointment being
      // moved, not the new one: moving a job that is already inside 24 hours is
      // the late change the $20 fee covers.
      const lateChange = isLateChange(booking.booking_date, booking.scheduled_time);
      const existingMetadata = (booking.metadata || {}) as Record<string, unknown>;

      // The marker is what lets the fee be collected for this job at all; a
      // move made with plenty of notice never gets one.
      const metadata = lateChange
        ? lateRescheduleMetadata(existingMetadata, booking.booking_date, booking.scheduled_time)
        : existingMetadata;

      const { error } = await supabase
        .from("bookings")
        .update({
          booking_date: date,
          scheduled_time: time,
          ...(lateChange ? { metadata } : {}),
        })
        .eq("id", booking.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      await writeJobConsoleAudit(booking.id, actor, {
        action: "Rescheduled",
        detail: `${booking.booking_date || "unscheduled"} ${booking.scheduled_time} → ${date} ${time}`,
        metadata: {
          from_date: booking.booking_date || null,
          from_time: booking.scheduled_time || null,
          to_date: date,
          to_time: time,
          late_change: lateChange,
        },
      });

      // Inside the 24-hour window a reschedule costs the same $20 as a late
      // cancellation, pulled from this job's own hold (or charged to the card
      // when no hold is open). With more notice the hold is simply released.
      let fee:
        | { ok: true; amount: number; paymentIntentId: string; alreadyCharged: boolean }
        | { ok: false; error: string }
        | null = null;

      if (lateChange) {
        const charged = await chargeRestockingFee({
          bookingId: booking.id,
          confirmedWithin24Hours: true,
        });

        if (charged.ok) {
          fee = {
            ok: true,
            amount: charged.amount,
            paymentIntentId: charged.paymentIntentId,
            alreadyCharged: charged.alreadyCharged,
          };
          await writeJobConsoleAudit(booking.id, actor, {
            action: "Late-reschedule fee charged",
            detail: `$${charged.amount.toFixed(2)} · ${
              charged.alreadyCharged ? "already charged" : `intent ${charged.paymentIntentId}`
            }`,
            metadata: {
              amount: charged.amount,
              payment_intent_id: charged.paymentIntentId,
              already_charged: charged.alreadyCharged,
            },
          });
        } else {
          fee = { ok: false, error: charged.error };
          // The move still happened. The failed fee stays visible on the job so
          // an operator can retry it from the appointments queue.
          await writeJobConsoleAudit(booking.id, actor, {
            action: "Late-reschedule fee failed",
            detail: charged.error,
            metadata: { requires_action: charged.requiresAction || false },
          });
        }
      } else {
        await releaseCardHoldsForBooking(booking.id, "rescheduled_outside_24h");
      }

      return NextResponse.json(
        { ok: true, date, time, lateChange, fee },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (body.action === "assign_technician") {
      const techId = String(body.technicianId || "");
      if (!UUID.test(techId)) return NextResponse.json({ error: "Choose a technician" }, { status: 400 });

      const { data: tech } = await supabase
        .from("profiles")
        .select("id, full_name, role")
        .eq("id", techId)
        .maybeSingle();
      if (!tech || tech.role !== "technician") {
        return NextResponse.json({ error: "That profile is not a technician" }, { status: 400 });
      }

      const { error } = await supabase
        .from("bookings")
        .update({ assigned_tech_id: tech.id })
        .eq("id", booking.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      await writeJobConsoleAudit(booking.id, actor, {
        action: "Installer assigned",
        detail: tech.full_name || tech.id,
        metadata: { technician_id: tech.id, technician_name: tech.full_name || null },
      });

      return NextResponse.json({ ok: true, technician: tech.full_name }, { headers: { "Cache-Control": "no-store" } });
    }

    if (body.action === "sale_info") {
      const metadata = {
        ...(booking.metadata as Record<string, unknown>),
        salesman: body.salesman ? String(body.salesman).slice(0, 120) : null,
        sale_channel: ["in_store_cash", "in_store_card", "online", "phone"].includes(body.channel)
          ? body.channel
          : null,
        sale_reference: body.reference ? String(body.reference).slice(0, 120) : null,
      };

      const { error } = await supabase.from("bookings").update({ metadata }).eq("id", booking.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });

      await writeJobConsoleAudit(booking.id, actor, {
        action: "Sale details updated",
        detail: `${metadata.salesman || "no salesman"} · ${metadata.sale_channel || "no channel"}`,
        metadata: {
          salesman: metadata.salesman,
          channel: metadata.sale_channel,
          reference: metadata.sale_reference,
        },
      });

      return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Action failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
