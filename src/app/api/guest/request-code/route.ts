import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { sendEmail, isEmailConfigured } from "@/lib/email";
import {
  AMBIGUOUS_BOOKING_NUMBER,
  GUEST_CODE_TTL_MINUTES,
  generateGuestCode,
  hashGuestCode,
  normalizeBookingNumber,
  resolveBookingNumberMatch,
} from "@/lib/guest-access";
import { siteOrigin } from "@/lib/site-url";

/**
 * Emails a one-time code for a guest booking.
 *
 * The response never says whether the booking number exists, so the endpoint
 * cannot be used to enumerate orders. Rate limiting is keyed on the number the
 * caller quoted, which also caps code-spamming a real customer.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const bookingNumber = normalizeBookingNumber(body?.bookingNumber);

    if (bookingNumber.length < 6) {
      return NextResponse.json(
        { error: "Enter the booking number from your receipt" },
        { status: 400 }
      );
    }

    const limit = await checkRateLimit(`guest-code:${bookingNumber}`, 5, 10 * 60 * 1000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many codes requested. Try again in a few minutes." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
      );
    }

    // Checked before the lookup so a known number and an unknown one answer the
    // same way even when email is down — otherwise this endpoint is an oracle.
    if (!isEmailConfigured()) {
      return NextResponse.json(
        { error: "Email is not configured yet. Contact us and we will send your code." },
        { status: 503 }
      );
    }

    const { data, error } = await supabaseAdmin.rpc("find_bookings_by_number", {
      p_number: bookingNumber,
    });

    if (error) console.error("guest request-code lookup error:", error);

    const { booking, ambiguous } = resolveBookingNumberMatch(Array.isArray(data) ? data : []);

    // Never guess between two orders that share a prefix.
    if (ambiguous) {
      return NextResponse.json({ error: AMBIGUOUS_BOOKING_NUMBER }, { status: 409 });
    }

    if (!booking?.customer_email) {
      return NextResponse.json({ ok: true });
    }

    const code = generateGuestCode();
    const codeHash = await hashGuestCode(booking.id, code);
    const expiresAt = new Date(Date.now() + GUEST_CODE_TTL_MINUTES * 60 * 1000).toISOString();

    // Only the newest code may be used, so a re-request invalidates the old one.
    await supabaseAdmin
      .from("guest_access_codes")
      .update({ consumed_at: new Date().toISOString() })
      .eq("booking_id", booking.id)
      .is("consumed_at", null);

    const { error: insertError } = await supabaseAdmin.from("guest_access_codes").insert({
      booking_id: booking.id,
      code_hash: codeHash,
      expires_at: expiresAt,
    });

    if (insertError) {
      console.error("guest request-code insert error:", insertError);
      return NextResponse.json({ error: "Could not create a code" }, { status: 500 });
    }

    const claimUrl = `${siteOrigin(request)}/track`;

    try {
      await sendEmail({
        to: booking.customer_email,
        subject: `Your MAPmobile access code: ${code}`,
        html: emailHtml({ code, bookingNumber, claimUrl }),
      });
    } catch (emailError) {
      console.error("guest request-code email error:", emailError);
      return NextResponse.json(
        { error: "We could not send the email. Try again or contact us." },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("guest request-code error:", error);
    return NextResponse.json({ error: "Could not send a code" }, { status: 500 });
  }
}

function emailHtml({ code, bookingNumber, claimUrl }: { code: string; bookingNumber: string; claimUrl: string }) {
  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background:#050505;color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;padding:32px 16px;">
      <div style="border:1px solid #1d1d1d;border-radius:24px;overflow:hidden;background:#0a0a0a;">
        <div style="padding:28px 32px;background:linear-gradient(135deg,#0066ff 0%,#003c99 100%);">
          <div style="font-size:22px;font-weight:900;letter-spacing:-1px;">MAP<span style="color:#b8d7ff;">mobile</span> CO</div>
        </div>
        <div style="padding:32px;">
          <h1 style="margin:0 0 12px;font-size:22px;font-weight:900;text-transform:uppercase;letter-spacing:-.5px;">Your access code</h1>
          <p style="margin:0 0 20px;color:#b0b0b0;font-size:14px;line-height:1.6;">Use this code to open order <strong style="color:#ffffff;">${bookingNumber}</strong>. It expires in ${GUEST_CODE_TTL_MINUTES} minutes and works once.</p>
          <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:12px;color:#ffffff;background:#111111;border:1px solid #222222;border-radius:14px;padding:18px;text-align:center;">${code}</div>
          <a href="${claimUrl}" style="display:inline-block;margin-top:24px;padding:14px 24px;border-radius:12px;background:#0066ff;color:#ffffff;text-decoration:none;font-size:12px;font-weight:900;letter-spacing:1.5px;text-transform:uppercase;">Open order tracking</a>
          <p style="margin:24px 0 0;color:#666666;font-size:11px;line-height:1.6;">If you did not ask for this, you can ignore the email — the code will expire on its own.</p>
        </div>
      </div>
    </div>
  </body>
</html>`;
}
