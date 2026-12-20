import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireOperator } from "@/lib/admin-auth";
import { stripe, stripeMode } from "@/lib/stripe";
import { attachBookingRelations } from "@/lib/booking-relations";
import { isUpsConfigured } from "@/lib/ups";
import { isEmailConfigured } from "@/lib/email";
import { isSmsConfigured } from "@/lib/sms";

export const dynamic = "force-dynamic";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

type HealthCheck = {
  id: string;
  label: string;
  ok: boolean;
  ms: number;
  detail?: string;
};

/**
 * Runs one probe and records how long it took. A probe throws to report a
 * failure; the thrown message is what the dashboard shows, so it has to be the
 * real reason (PostgREST code + message), not a generic label.
 */
async function timed(
  id: string,
  label: string,
  probe: () => Promise<string | void>
): Promise<HealthCheck> {
  const startedAt = Date.now();
  try {
    const detail = await probe();
    return { id, label, ok: true, ms: Date.now() - startedAt, detail: detail || undefined };
  } catch (error: any) {
    return {
      id,
      label,
      ok: false,
      ms: Date.now() - startedAt,
      detail: error?.message || String(error),
    };
  }
}

function tableCheck(table: string, columns: string, label: string) {
  return timed(table, label, async () => {
    const { error, count } = await supabase
      .from(table)
      .select(columns, { count: "exact", head: true });
    if (error) throw new Error(error.message);
    return `${count ?? 0} rows`;
  });
}

export async function GET(request: NextRequest) {
  const auth = await requireOperator(request, { permission: "diagnostics.view" });
  if (!auth.ok) return auth.response;

  const checks = await Promise.all([
    tableCheck("bookings", "id,status,created_at", "Bookings table"),
    tableCheck("profiles", "id,full_name,email", "Profiles table"),
    tableCheck("booking_payments", "amount,status,booking_id", "Payments ledger"),
    tableCheck("services", "id,name", "Services table"),
    tableCheck("vehicles", "id,make,model", "Vehicles table"),
    tableCheck("addresses", "id,street,city,state", "Addresses table"),
    timed("booking-relations", "Booking relation joins", async () => {
      const { data, error } = await supabase
        .from("bookings")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(5);
      if (error) throw new Error(error.message);
      const rows = await attachBookingRelations(supabase, data || []);
      return rows.length ? `${rows.length} recent bookings joined` : "no bookings yet";
    }),
    timed("stripe", "Stripe API", async () => {
      if (!stripe) throw new Error("STRIPE_SECRET_KEY is not set");
      // Reaching the test gateway on a production deployment is a failure, not
      // a pass: checkout refuses every card payment there.
      const mode = stripeMode();
      if (process.env.VERCEL_ENV === "production" && mode !== "live") {
        throw new Error(
          `${mode} gateway on a production deployment — card payments and refunds are refused until the live keys are set`
        );
      }
      const recent = await stripe.paymentIntents.list({ limit: 1 });
      return `${mode} gateway reachable (${recent.data.length} recent intent${recent.data.length === 1 ? "" : "s"})`;
    }),
    // The browser key and the server key must belong to the same gateway, or
    // the card form cannot confirm the payment the server created.
    timed("stripe-keys", "Stripe key pair", async () => {
      const publishable = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "";
      if (!publishable) {
        throw new Error("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is not set — the card form cannot load");
      }
      const mode = stripeMode();
      if (mode === "none") throw new Error("STRIPE_SECRET_KEY is not set");
      const browserMode = /^(pk|rk)_live_/.test(publishable) ? "live" : "test";
      if (browserMode !== mode) {
        throw new Error(
          `browser key is ${browserMode} and server key is ${mode} — card payments will fail`
        );
      }
      return `${mode} key pair`;
    }),
    timed("stripe-webhook", "Stripe webhook secret", async () => {
      const secret = process.env.STRIPE_WEBHOOK_SECRET || "";
      if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET is not set");
      if (!secret.startsWith("whsec_")) {
        throw new Error("STRIPE_WEBHOOK_SECRET is not a signing secret (it must start with whsec_)");
      }
      return "configured";
    }),
    // Notification and carrier channels are optional at boot, but the shop has to
    // be able to see which ones are silently off instead of guessing.
    timed("email", "Email delivery (Resend)", async () => {
      if (!isEmailConfigured()) throw new Error("RESEND_API_KEY is not set — no booking or reset emails are sent");
      return process.env.RESEND_FROM_EMAIL ? `from ${process.env.RESEND_FROM_EMAIL}` : "configured";
    }),
    timed("sms", "SMS delivery (Surge)", async () => {
      if (!isSmsConfigured()) throw new Error("SURGE_API_KEY is not set — no confirmation, reminder or on-the-way texts");
      return "configured";
    }),
    timed("ups", "UPS rating", async () => {
      if (!isUpsConfigured())
        throw new Error(
          "UPS_CLIENT_ID, UPS_CLIENT_SECRET, UPS_ACCOUNT_NUMBER and the UPS_SHIPPER_* address are not all set — checkout uses the shipping_rates table"
        );
      return "configured";
    }),
  ]);

  const failing = checks.filter((check) => !check.ok);

  return NextResponse.json(
    {
      status: failing.length === 0 ? "operational" : "degraded",
      checkedAt: new Date().toISOString(),
      checks,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
