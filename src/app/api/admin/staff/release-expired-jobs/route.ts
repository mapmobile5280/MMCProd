import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { logAudit } from "@/lib/audit-logger";

export async function POST(req: Request) {
  const auth = await requireStaff(req, { permission: "jobs.manage" });
  if ("response" in auth) return auth.response;

  try {
    const now = new Date();
    const fifteenMinsAgo = new Date(now.getTime() - 15 * 60000);

    // 1. Find jobs that have exceeded the 15-minute grace period
    const { data: expiredJobs, error: fetchError } = await supabaseAdmin
      .from("bookings")
      .select("*")
      .not("opt_in_at", "is", null)
      .lt("opt_in_at", fifteenMinsAgo.toISOString());

    if (fetchError) throw fetchError;

    if (!expiredJobs || expiredJobs.length === 0) {
      return NextResponse.json({ success: true, count: 0 });
    }

    const releasedIds = [];
    for (const job of expiredJobs) {
      const techId = job.assigned_tech_id;
      const lockoutTime = new Date(now.getTime() + 20 * 60000);

      // 2. Release Job and Apply Lockout
      const { error: updateError } = await supabaseAdmin
        .from("bookings")
        .update({
          assigned_tech_id: null,
          status: "pending",
          opt_in_at: null,
          lockout_until: lockoutTime.toISOString(),
          last_attempted_tech_id: techId,
          metadata: {
            ...(job.metadata || {}),
            job_phase: null,
            en_route_at: null,
          },
          updated_at: now.toISOString()
        })
        .eq("id", job.id);

      if (!updateError) {
        releasedIds.push(job.id);

        if (techId) {
          await supabaseAdmin
            .from("profiles")
            .update({ tech_status: "available" })
            .eq("id", techId);
        }

        // 3. Log audit for each release
        await logAudit({
      client: supabaseAdmin,
          action: "RELEASE_JOB_EXPIRED",
          entityType: "booking",
          entityId: job.id,
          metadata: {
            tech_id: techId,
            lockout_until: lockoutTime.toISOString(),
            reason: "15-minute grace period expired"
          }
        });
      }
    }

    return NextResponse.json({ 
      success: true, 
      count: releasedIds.length, 
      releasedIds 
    });
  } catch (error: any) {
    console.error("Release Expired Jobs Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
