import { supabaseAdmin } from "./supabase-admin";

/**
 * One operator action on a job.
 *
 * Every entry is written to the audits table with `source: "job_console"`, which
 * is what the job console's own log panel reads. The split-payment route writes
 * the same shape, so money taken at the counter shows up in the same trail.
 */
export type OperatorActor = {
  id: string;
  email: string;
  role: string;
  name: string;
  mapId: string | null;
};

export async function writeJobConsoleAudit(
  bookingId: string,
  actor: OperatorActor,
  entry: { action: string; detail: string; metadata?: Record<string, unknown> }
) {
  const { error } = await supabaseAdmin.from("audits").insert({
    performed_by: actor.id,
    performer_map_id: actor.mapId,
    action: entry.action,
    entity_type: "booking",
    entity_id: bookingId,
    metadata: {
      source: "job_console",
      detail: entry.detail,
      operator_name: actor.name,
      operator_email: actor.email,
      operator_role: actor.role,
      ...entry.metadata,
    },
  });

  if (error) console.error("Job console audit write failed:", error.message);
  return !error;
}
