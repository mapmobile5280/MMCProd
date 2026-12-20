import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { sendEmail } from "@/lib/email";

export async function GET(request: Request) {
  const staff = await requireStaff(request, { permission: "messages.view" });
  if ("response" in staff) return staff.response;

  const { searchParams } = new URL(request.url);
  const userId = searchParams.get("userId");

  let query = supabaseAdmin
    .from("communications")
    .select("*")
    .order("sent_at", { ascending: false });

  if (userId) {
    query = query.eq("user_id", userId);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Recipient details come from profiles: the old embed pointed at Better Auth's
  // "user" table, which this app never populates.
  const rows = data ?? [];
  const userIds = Array.from(new Set(rows.map((r: any) => r.user_id).filter(Boolean)));
  const { data: profiles } = userIds.length
    ? await supabaseAdmin.from("profiles").select("id, full_name, email").in("id", userIds)
    : { data: [] as any[] };
  const byId = new Map((profiles ?? []).map((p: any) => [String(p.id), p]));

  return NextResponse.json(
    rows.map((row: any) => {
      const recipient = byId.get(String(row.user_id));
      return {
        ...row,
        user: recipient ? { name: recipient.full_name, email: recipient.email } : null,
      };
    })
  );
}

export async function POST(request: Request) {
  const staff = await requireStaff(request, { permission: "messages.send" });
  if ("response" in staff) return staff.response;

  const body = await request.json();
  const { userId, subject, content, recipientEmail } = body;

  if (!userId || !subject || !content || !recipientEmail) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  try {
    // 1. Send Email via Resend
    await sendEmail({
      to: recipientEmail,
      subject: subject,
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f9f9f9;">
          <h2 style="color: #0066ff;">Message from MAPmobile</h2>
          <div style="background-color: #ffffff; padding: 20px; border-radius: 8px; border: 1px solid #eeeeee;">
            ${content.replace(/\n/g, '<br/>')}
          </div>
          <p style="color: #666666; font-size: 12px; margin-top: 20px;">
            This is an automated message from MAPmobile. Please do not reply directly to this email.
          </p>
        </div>
      `,
    });

    // 2. Save to database
    const { data, error } = await supabaseAdmin
      .from("communications")
      .insert({
        user_id: userId,
        subject,
        content,
        sender_id: staff.session.userId,
        status: "sent",
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json(data);
  } catch (error: any) {
    console.error("Failed to send communication:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
