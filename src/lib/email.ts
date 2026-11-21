import { Resend } from "resend";

// Constructed lazily: building without RESEND_API_KEY must not throw at import time.
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const DEFAULT_FROM = process.env.RESEND_FROM_EMAIL || "MAPmobile <onboarding@resend.dev>";

export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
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
  from = DEFAULT_FROM
}: SendEmailOptions) {
  if (!resend) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  try {
    const { data, error } = await resend.emails.send({
      from,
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
