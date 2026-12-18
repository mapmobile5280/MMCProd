import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { callerKey, isSameOrigin } from "@/lib/request-guard";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { INSTALL_EMAIL } from "@/lib/business-contact";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME = 120;
const MAX_EMAIL = 254;
const MAX_VEHICLE = 200;
const MAX_MESSAGE = 5000;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Saves a quote request. Nothing is dropped and no success is shown unless the
 * message is stored. If email is configured, the shop also gets a copy.
 */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Request blocked." }, { status: 403 });
  }

  const limit = await checkRateLimit(`contact:${callerKey(request)}`, 5, 10 * 60 * 1000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many messages sent. Try again in a few minutes or call us." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  // Hidden field filled only by bots. Pretend success and store nothing.
  if (typeof body.website === "string" && body.website.trim() !== "") {
    return NextResponse.json({ ok: true });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const vehicle = typeof body.vehicle === "string" ? body.vehicle.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!name || name.length > MAX_NAME) {
    return NextResponse.json({ error: "Enter your name." }, { status: 400 });
  }
  if (!EMAIL_PATTERN.test(email) || email.length > MAX_EMAIL) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (vehicle.length > MAX_VEHICLE) {
    return NextResponse.json({ error: "Vehicle details are too long." }, { status: 400 });
  }
  if (!message || message.length > MAX_MESSAGE) {
    return NextResponse.json(
      { error: `Enter a message of up to ${MAX_MESSAGE} characters.` },
      { status: 400 }
    );
  }

  const { error: insertError } = await supabaseAdmin.from("contact_messages").insert({
    name,
    email,
    vehicle: vehicle || null,
    message,
    source: "contact_page",
  });

  if (insertError) {
    console.error("Contact message insert failed:", insertError);
    return NextResponse.json(
      { error: "We could not save your message. Call or text us instead." },
      { status: 500 }
    );
  }

  if (isEmailConfigured()) {
    try {
      await sendEmail({
        to: INSTALL_EMAIL,
        subject: `New quote request from ${name}`,
        html: `
          <div style="font-family:Arial,sans-serif;line-height:1.6;color:#111;">
            <h2 style="margin:0 0 12px;">New quote request</h2>
            <p><strong>Name:</strong> ${escapeHtml(name)}</p>
            <p><strong>Email:</strong> ${escapeHtml(email)}</p>
            <p><strong>Vehicle / boat:</strong> ${escapeHtml(vehicle || "Not provided")}</p>
            <p><strong>Message:</strong></p>
            <p style="white-space:pre-wrap;">${escapeHtml(message)}</p>
          </div>
        `,
      });
    } catch (emailError) {
      // The message is already saved, so an email outage must not lose it or
      // tell the customer the request failed.
      console.error("Contact notification email failed:", emailError);
    }
  }

  return NextResponse.json({ ok: true });
}
