import { Resend } from "resend";

// Constructed lazily: building without RESEND_API_KEY must not throw at import time.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// A verified sending domain is required. The Resend test sender
// (onboarding@resend.dev) only delivers to the account owner, so it is never
// used as a silent fallback for customer mail.
const DEFAULT_FROM = process.env.RESEND_FROM_EMAIL?.trim() || "";

export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && DEFAULT_FROM);
}

interface SendEmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  from?: string;
}

export async function sendEmail({ 
  to, 
  subject, 
  html, 
  from
}: SendEmailOptions) {
  const sender = from?.trim() || DEFAULT_FROM;
  if (!resend || !sender) {
    throw new Error("Email is not configured (RESEND_API_KEY and RESEND_FROM_EMAIL are required)");
  }

  try {
    const { data, error } = await resend.emails.send({
      from: sender,
      to,
      subject,
      html,
    });

    if (error) {
      console.error("Resend error:", error);
      throw new Error(error.message);
    }

    return data;
  } catch (error: any) {
    console.error("Error sending email:", error);
    throw error;
  }
}
