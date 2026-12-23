import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { requireOperator } from "@/lib/admin-auth";
import { billablePaidAmount, round2, type LedgerRow } from "@/lib/payment-plans";
import { recomputeBookingBalance } from "@/lib/ledger";
import { writeJobConsoleAudit, type OperatorActor } from "@/lib/job-audit";
import { normalizePromoCode } from "@/lib/promo";
import { consumeStoreCredit, issueStoreCredit, restoreStoreCredit, storeCreditCode } from "@/lib/store-credit";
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
      .select("id, amount, payment_intent_id, payment_method, payment_type, performed_by, status, notes, created_at, refund_request_id, provider_refund_id, credit_id")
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

      const method = ["cash", "card", "check", "other", "store_credit"].includes(body.method)
        ? body.method
        : "cash";
      let creditPromoId: string | null = null;
      let appliedCreditCode: string | null = null;

      if (method === "store_credit") {
        const code = normalizePromoCode(String(body.creditCode || ""));
        if (!code) {
          return NextResponse.json({ error: "Enter the store credit code." }, { status: 400 });
        }
        const { data: promo } = await supabase
          .from("promo_codes")
          .select("id, code, source, customer_id, email")
          .eq("code", code)
          .maybeSingle();
        if (!promo || !["store_credit", "gift_card", "service_credit"].includes(String(promo.source))) {
          return NextResponse.json({ error: "That store credit code is not valid." }, { status: 400 });
        }
        if (promo.customer_id && booking.user_id && promo.customer_id !== booking.user_id) {
          return NextResponse.json({ error: "That store credit belongs to a different customer." }, { status: 400 });
        }
        const consumed = await consumeStoreCredit(supabase, String(promo.id), amount);
        if (!consumed.ok) {
          return NextResponse.json(
            { error: `That store credit does not have $${amount.toFixed(2)} available.` },
            { status: 400 }
          );
        }
        creditPromoId = String(promo.id);
        appliedCreditCode = String(promo.code);
      }

      const { data: appliedPayment, error } = await supabase
        .from("booking_payments")
        .insert({
          booking_id: booking.id,
          amount,
          payment_intent_id: `manual-${randomUUID()}`,
          payment_method: method,
          payment_type: method === "store_credit" ? "store_credit" : "manual",
          credit_id: creditPromoId,
          // performed_by is a uuid (the operator); the salesman name is text.
          performed_by: auth.operator.id,
          performer_map_id: body.salesman ? String(body.salesman).slice(0, 120) : null,
          status: "succeeded",
          notes: [
            method === "store_credit"
              ? `Store credit ${appliedCreditCode} applied in store`
              : body.note
                ? String(body.note).slice(0, 200)
                : `Manual ${method} payment`,
            body.salesman ? `salesman ${String(body.salesman).slice(0, 80)}` : null,
            `by ${by}`,
          ]
            .filter(Boolean)
            .join(" · ")
            .slice(0, 300),
        })
        .select("id")
        .single();
      if (error) {
        if (creditPromoId) await restoreStoreCredit(supabase, creditPromoId, amount);
        return NextResponse.json({ error: error.message }, { status: 400 });
      }

      const balance = await recomputeBookingBalance(booking.id);
      await writeJobConsoleAudit(booking.id, actor, {
        action: method === "store_credit" ? "Store credit payment" : `Manual ${method} payment`,
        detail: `$${amount.toFixed(2)}${appliedCreditCode ? ` · ${appliedCreditCode}` : ""}${body.salesman ? ` · salesman ${body.salesman}` : ""}${body.note ? ` · ${body.note}` : ""}`,
        metadata: {
          amount,
          method,
          credit_id: creditPromoId,
          credit_code: appliedCreditCode,
          salesman: body.salesman || null,
          note: body.note || null,
          ledger_id: appliedPayment?.id || null,
        },
      });

      return NextResponse.json({ ok: true, balance }, { headers: { "Cache-Control": "no-store" } });
    }

    if (body.action === "refund") {
      const amount = round2(Number(body.amount));
      if (!(amount > 0)) return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 });

      const rawRequestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
      const requestId = /^[A-Za-z0-9_-]{8,80}$/.test(rawRequestId) ? rawRequestId : randomUUID();
      const requestedTender = ["auto", "card", "cash", "check", "other", "store_credit"].includes(body.tender)
        ? String(body.tender)
        : "auto";
      const salesman = body.salesman ? String(body.salesman).slice(0, 120) : null;
      const reason = String(body.reason || "Refund issued from the job console").slice(0, 200);

      // A real refund request id makes retries safe, including retries after a
      // network timeout or a staff double-click.
      const { data: existingRequest } = await supabase
        .from("booking_payments")
        .select("id, booking_id, status, payment_method, provider_refund_id, credit_id, amount")
        .eq("refund_request_id", requestId)
        .maybeSingle();
      if (existingRequest) {
        if (existingRequest.booking_id !== booking.id) {
          return NextResponse.json({ error: "That refund request belongs to another job." }, { status: 400 });
        }
        let existingStatus = String(existingRequest.status || "pending");
        let existingProviderId = existingRequest.provider_refund_id || null;
        if (existingStatus === "pending" && existingProviderId && stripe) {
          try {
            const current = await stripe.refunds.retrieve(String(existingProviderId));
            existingStatus =
              current.status === "succeeded"
                ? "succeeded"
                : current.status === "failed" || current.status === "canceled"
                  ? "failed"
                  : "pending";
            await supabase.from("booking_payments").update({ status: existingStatus }).eq("id", existingRequest.id);
          } catch {
            // Keep the row pending and let the webhook update it.
          }
        }
        // A pending card request saved without a Stripe answer can be resumed
        // safely: the same request id produces the same idempotency key, so
        // Stripe returns the original refund if it exists, or sends it now if
        // the first call never reached Stripe.
        if (
          existingStatus === "pending" &&
          !existingProviderId &&
          existingRequest.payment_method === "card" &&
          stripe
        ) {
          const blocked = stripeGatewayBlocked();
          if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
          const pendingAmount = round2(Math.abs(Number(existingRequest.amount) || 0));
          const { data: cardRows, error: cardRowsError } = await supabase
            .from("booking_payments")
            .select("amount, payment_intent_id, payment_method, payment_type, status")
            .eq("booking_id", booking.id)
            .eq("status", "succeeded");
          if (cardRowsError) {
            return NextResponse.json({ error: "Could not read the payment ledger." }, { status: 500 });
          }
          const cardIntent = (cardRows || []).find(
            (row) =>
              Number(row.amount) > 0 &&
              row.payment_method === "card" &&
              row.payment_type !== "arrival_fee" &&
              row.payment_type !== "restocking_fee" &&
              String(row.payment_intent_id || "").startsWith("pi_") &&
              !String(row.payment_intent_id || "").includes(":")
          )?.payment_intent_id;
          if (cardIntent && pendingAmount > 0) {
            try {
              const refund = await stripe.refunds.create(
                {
                  payment_intent: String(cardIntent),
                  amount: Math.round(pendingAmount * 100),
                  metadata: {
                    source: "job_console_refund",
                    booking_id: booking.id,
                    refund_request_id: requestId,
                    issued_by: by,
                    reason,
                  },
                },
                { idempotencyKey: `job-refund-${booking.id}-${requestId}` }
              );
              existingProviderId = refund.id;
              existingStatus =
                refund.status === "succeeded"
                  ? "succeeded"
                  : refund.status === "failed" || refund.status === "canceled"
                    ? "failed"
                    : "pending";
              await supabase
                .from("booking_payments")
                .update({
                  status: existingStatus,
                  provider_refund_id: refund.id,
                  notes: [reason, `request ${requestId}`, `stripe ${refund.id}`]
                    .join(" · ")
                    .slice(0, 300),
                })
                .eq("id", existingRequest.id);
            } catch (resumeError) {
              const message = resumeError instanceof Error ? resumeError.message : "";
              // Another call with this idempotency key is still in flight.
              if (/still in progress|idempotency/i.test(message)) {
                return NextResponse.json(
                  { error: "This refund is still processing. Wait a moment and refresh.", requestId },
                  { status: 409 }
                );
              }
              await supabase
                .from("booking_payments")
                .update({ status: "failed", notes: [reason, `request ${requestId}`, message].join(" · ").slice(0, 300) })
                .eq("id", existingRequest.id);
              await recomputeBookingBalance(booking.id);
              return NextResponse.json(
                { error: "Stripe refused the refund. No money was returned. Check the card and try again.", requestId },
                { status: 402 }
              );
            }
          }
        }
        if (existingStatus === "failed") {
          return NextResponse.json(
            { error: "This refund request failed. Start a new refund request.", requestId },
            { status: 400 }
          );
        }
        if (existingStatus === "pending") {
          return NextResponse.json(
            { error: "This refund is still processing. Wait a moment and refresh.", requestId },
            { status: 409 }
          );
        }
        let existingCode: string | null = null;
        if (existingRequest.credit_id) {
          const { data: promo } = await supabase
            .from("promo_codes")
            .select("code")
            .eq("id", existingRequest.credit_id)
            .maybeSingle();
          existingCode = promo?.code || null;
        }
        const balance = await recomputeBookingBalance(booking.id);
        return NextResponse.json(
          {
            ok: true,
            alreadyRecorded: true,
            requestId,
            refundedViaStripe: existingRequest.payment_method === "card" && Boolean(existingProviderId),
            refundStatus: existingStatus,
            ...(existingCode ? { code: existingCode, creditCode: existingCode } : {}),
            balance,
          },
          { headers: { "Cache-Control": "no-store" } }
        );
      }

      const { data: ledger, error: ledgerError } = await supabase
        .from("booking_payments")
        .select("amount, payment_intent_id, payment_method, payment_type, status, credit_id, refund_request_id")
        .eq("booking_id", booking.id)
        .eq("status", "succeeded");
      if (ledgerError) {
        return NextResponse.json({ error: "Could not read the payment ledger." }, { status: 500 });
      }

      // Arrival and restocking fees are extra charges, not refundable order
      // money. Only real order payments count toward the refund limit.
      const refundableRows = (ledger || []).filter(
        (row) => row.payment_type !== "arrival_fee" && row.payment_type !== "restocking_fee"
      );
      const collected = round2(Math.max(0, billablePaidAmount(refundableRows as LedgerRow[])));
      if (!(collected > 0)) {
        return NextResponse.json(
          { error: "Nothing has been collected on this job, so there is nothing to refund." },
          { status: 400 }
        );
      }
      if (amount > collected + 0.001) {
        return NextResponse.json(
          { error: `Refund cannot exceed the $${collected.toFixed(2)} refundable on this job.` },
          { status: 400 }
        );
      }

      const cardPayments = refundableRows.filter(
        (row) =>
          Number(row.amount) > 0 &&
          String(row.payment_intent_id || "").startsWith("pi_") &&
          !String(row.payment_intent_id || "").includes(":")
      );

      const counterAvailable = (method: string) => {
        const paid = refundableRows
          .filter(
            (row) =>
              Number(row.amount) > 0 &&
              row.payment_method === method &&
              !String(row.payment_intent_id || "").startsWith("pi_")
          )
          .reduce((sum, row) => sum + Number(row.amount), 0);
        const returned = Math.abs(
          refundableRows
            .filter(
              (row) =>
                Number(row.amount) < 0 &&
                row.payment_method === method &&
                !String(row.payment_intent_id || "").startsWith("stripe-refund")
            )
            .reduce((sum, row) => sum + Number(row.amount), 0)
        );
        return round2(Math.max(0, paid - returned));
      };
      const available = {
        cash: counterAvailable("cash"),
        check: counterAvailable("check"),
        other: counterAvailable("other"),
      };
      const hasStoreCreditCollected = refundableRows.some(
        (row) => Number(row.amount) > 0 && row.payment_method === "store_credit"
      );

      const cardTarget = async () => {
        if (!cardPayments.length) {
          return { ok: false as const, status: 400, error: "This job has no card payment to refund. Use another tender." };
        }
        if (!stripe) {
          return { ok: false as const, status: 503, error: "Card money cannot be returned right now: Stripe is not configured." };
        }
        const gatewayBlocked = stripeGatewayBlocked();
        if (gatewayBlocked) return { ok: false as const, status: 503, error: gatewayBlocked };

        const seen = new Set<string>();
        let paymentIntentId: string | null = null;
        let cardAvailable = 0;
        let totalAvailable = 0;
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
          const left = round2(captured - alreadyRefunded);
          if (left <= 0.001) continue;
          totalAvailable = round2(totalAvailable + left);
          if (left > cardAvailable) {
            paymentIntentId = intent;
            cardAvailable = left;
          }
        }
        if (!paymentIntentId) {
          return { ok: false as const, status: 400, error: "This job's card payment was already refunded. Use another tender for the rest." };
        }
        if (amount > cardAvailable + 0.001) {
          return {
            ok: false as const,
            status: 400,
            error: `Refund cannot exceed the $${cardAvailable.toFixed(2)} still refundable on one card payment ($${totalAvailable.toFixed(2)} across the job). Use another tender for the rest.`,
          };
        }
        return { ok: true as const, paymentIntentId, cardAvailable, totalAvailable };
      };

      let resolvedTender = requestedTender;
      let cardInfo: { paymentIntentId: string; cardAvailable: number; totalAvailable: number } | null = null;

      if (requestedTender === "card" || requestedTender === "auto") {
        const target = await cardTarget();
        if (requestedTender === "card") {
          if (!target.ok) return NextResponse.json({ error: target.error }, { status: target.status });
          cardInfo = { paymentIntentId: target.paymentIntentId, cardAvailable: target.cardAvailable, totalAvailable: target.totalAvailable };
        } else if (target.ok) {
          cardInfo = { paymentIntentId: target.paymentIntentId, cardAvailable: target.cardAvailable, totalAvailable: target.totalAvailable };
          resolvedTender = "card";
        } else {
          const counter = (["cash", "check", "other"] as const).find(
            (method) => available[method] + 0.001 >= amount
          );
          if (counter) {
            resolvedTender = counter;
          } else if (hasStoreCreditCollected) {
            resolvedTender = "store_credit";
          } else if (cardPayments.length) {
            return NextResponse.json({ error: target.error }, { status: target.status });
          } else {
            return NextResponse.json(
              { error: "No single tender has enough money to refund this amount. Use store credit or refund a smaller amount." },
              { status: 400 }
            );
          }
        }
      }

      if (resolvedTender === "cash" || resolvedTender === "check" || resolvedTender === "other") {
        if (amount > available[resolvedTender] + 0.001) {
          return NextResponse.json(
            {
              error: `Only $${available[resolvedTender].toFixed(2)} of this job was taken in ${
                resolvedTender === "cash" ? "cash" : resolvedTender
              }, so a ${resolvedTender} refund cannot be larger.`,
            },
            { status: 400 }
          );
        }
      }

      const requestReference = `refund-request-${requestId}`;
      const baseNote = [reason, `request ${requestId}`].join(" · ").slice(0, 260);
      let ledgerRowId: string | null = null;
      let providerRefundId: string | null = null;
      let refundStatus = "succeeded";
      let refundedViaStripe = false;
      let creditCode: string | null = null;
      let creditId: string | null = null;

      if (resolvedTender === "card") {
        // Write the pending row first. If Stripe then refuses, the row stays
        // as a failed record; if the request times out, the same request id
        // finds this row and never starts a second refund.
        const { data: pending, error: pendingError } = await supabase
          .from("booking_payments")
          .insert({
            booking_id: booking.id,
            amount: -amount,
            payment_intent_id: requestReference,
            refund_request_id: requestId,
            payment_method: "card",
            payment_type: "refund",
            performed_by: auth.operator.id,
            performer_map_id: salesman,
            status: "pending",
            notes: [baseNote, cardInfo?.paymentIntentId ? `card ${cardInfo.paymentIntentId}` : null]
              .filter(Boolean)
              .join(" · ")
              .slice(0, 300),
          })
          .select("id")
          .single();
        if (pendingError || !pending) {
          return NextResponse.json({ error: pendingError?.message || "Could not start the refund." }, { status: 500 });
        }
        ledgerRowId = pending.id;

        try {
          const refund = await stripe!.refunds.create(
            {
              payment_intent: cardInfo!.paymentIntentId,
              amount: Math.round(amount * 100),
              metadata: {
                source: "job_console_refund",
                booking_id: booking.id,
                refund_request_id: requestId,
                issued_by: by,
                reason,
              },
            },
            { idempotencyKey: `job-refund-${booking.id}-${requestId}` }
          );
          providerRefundId = refund.id;
          refundStatus =
            refund.status === "succeeded"
              ? "succeeded"
              : refund.status === "failed" || refund.status === "canceled"
                ? "failed"
                : "pending";
          refundedViaStripe = refundStatus === "succeeded";
          await supabase
            .from("booking_payments")
            .update({
              status: refundStatus,
              provider_refund_id: refund.id,
              notes: [baseNote, `stripe ${refund.id}`].join(" · ").slice(0, 300),
            })
            .eq("id", ledgerRowId);
        } catch (refundError) {
          const detail = refundError instanceof Error ? refundError.message : "Stripe refused the refund.";
          await supabase
            .from("booking_payments")
            .update({ status: "failed", notes: [baseNote, detail].join(" · ").slice(0, 300) })
            .eq("id", ledgerRowId);
          await recomputeBookingBalance(booking.id);
          return NextResponse.json(
            { error: "Stripe refused the refund. No money was returned. Check the card and try again." },
            { status: 402 }
          );
        }
        if (refundStatus === "failed") {
          await recomputeBookingBalance(booking.id);
          return NextResponse.json({ error: "Stripe reported the refund failed. No money was returned." }, { status: 400 });
        }
      } else if (resolvedTender === "store_credit") {
        const { data: pending, error: pendingError } = await supabase
          .from("booking_payments")
          .insert({
            booking_id: booking.id,
            amount: -amount,
            payment_intent_id: requestReference,
            refund_request_id: requestId,
            payment_method: "store_credit",
            payment_type: "refund",
            performed_by: auth.operator.id,
            performer_map_id: salesman,
            status: "pending",
            notes: `${baseNote} · store credit`,
          })
          .select("id")
          .single();
        if (pendingError || !pending) {
          return NextResponse.json({ error: pendingError?.message || "Could not start the refund." }, { status: 500 });
        }
        ledgerRowId = pending.id;

        // Restore the credit the customer used when possible; otherwise issue
        // a new credit record and code.
        const originalRow = refundableRows.find(
          (row) =>
            Number(row.amount) > 0 &&
            row.payment_method === "store_credit" &&
            (row.credit_id || String(row.payment_intent_id || "").startsWith("store-credit-apply-"))
        );
        const originalCreditId = originalRow
          ? String(originalRow.credit_id || String(originalRow.payment_intent_id).replace("store-credit-apply-", ""))
          : "";
        let restored = originalCreditId ? await restoreStoreCredit(supabase, originalCreditId, amount) : false;
        if (restored) {
          creditId = originalCreditId;
          const { data: promo } = await supabase
            .from("promo_codes")
            .select("code")
            .eq("id", originalCreditId)
            .maybeSingle();
          creditCode = promo?.code || null;
        } else {
          const issued = await issueStoreCredit(supabase, {
            code: storeCreditCode(),
            value: amount,
            source: "store_credit",
            customerId: booking.user_id || null,
            email: booking.customer_email || null,
            note: reason,
          });
          if (issued.error) {
            await supabase.from("booking_payments").update({ status: "failed" }).eq("id", ledgerRowId);
            await recomputeBookingBalance(booking.id);
            return NextResponse.json(
              { error: issued.error || "The store credit could not be issued." },
              { status: 400 }
            );
          }
          creditId = issued.promoId;
          creditCode = issued.code;
        }

        await supabase
          .from("booking_payments")
          .update({
            status: "succeeded",
            credit_id: creditId,
            notes: [baseNote, `store credit ${creditCode || ""}`].filter(Boolean).join(" · ").slice(0, 300),
          })
          .eq("id", ledgerRowId);
      } else {
        const { error } = await supabase.from("booking_payments").insert({
          booking_id: booking.id,
          amount: -amount,
          payment_intent_id: requestReference,
          refund_request_id: requestId,
          payment_method: resolvedTender,
          payment_type: "refund",
          performed_by: auth.operator.id,
          performer_map_id: salesman,
          status: "succeeded",
          notes: baseNote,
        });
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      }

      const balance = await recomputeBookingBalance(booking.id);
      const via = refundedViaStripe ? "stripe" : resolvedTender === "store_credit" ? "store credit" : resolvedTender;
      await writeJobConsoleAudit(booking.id, actor, {
        action: "Refund",
        detail: `$${amount.toFixed(2)} via ${via}${creditCode ? ` · ${creditCode}` : ""}${body.reason ? ` · ${body.reason}` : ""}`,
        metadata: {
          amount,
          tender: resolvedTender,
          via: resolvedTender,
          request_id: requestId,
          payment_intent_id: cardInfo?.paymentIntentId || null,
          provider_refund_id: providerRefundId,
          credit_id: creditId,
          credit_code: creditCode,
          collected_before: collected,
          reason: body.reason ? String(body.reason).slice(0, 200) : null,
        },
      });

      return NextResponse.json(
        {
          ok: true,
          requestId,
          tender: resolvedTender,
          refundedViaStripe,
          refundStatus,
          providerRefundId,
          ...(creditCode ? { code: creditCode, creditCode } : {}),
          balance,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (body.action === "credit") {
      const amount = round2(Number(body.amount));
      if (!(amount > 0)) return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 });

      const issued = await issueStoreCredit(supabase, {
        code: storeCreditCode(),
        value: amount,
        source: body.mode === "gift_card" ? "gift_card" : "service_credit",
        customerId: booking.user_id || null,
        email: booking.customer_email || null,
        note: String(body.reason || `Adjustment on job ${booking.id}`).slice(0, 200),
      });

      if (issued.error) {
        return NextResponse.json({ error: issued.error }, { status: 400 });
      }

      await writeJobConsoleAudit(booking.id, actor, {
        action: body.mode === "gift_card" ? "Gift card issued" : "Credit code issued",
        detail: `${issued.code} for $${amount.toFixed(2)}${body.reason ? ` · ${body.reason}` : ""}`,
        metadata: {
          code: issued.code,
          credit_id: issued.promoId || null,
          store_credit_id: issued.creditId || null,
          amount,
          mode: body.mode === "gift_card" ? "gift_card" : "credit",
          reason: body.reason ? String(body.reason).slice(0, 200) : null,
        },
      });

      return NextResponse.json(
        { ok: true, code: issued.code, value: issued.value, endsAt: issued.expiresAt },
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
