import type { SupabaseClient } from "@supabase/supabase-js";

export type AuditProfile = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
  map_id: string | null;
};

/**
 * Attaches the profile of the person who performed each audit row.
 *
 * `audits.performed_by` has no foreign key to `profiles`, so a PostgREST embed
 * (`profiles!audits_performed_by_fkey`) fails with PGRST200 and the whole audit
 * list returns 400. The rows are joined here instead, the same way the booking
 * relations are.
 */
export async function attachAuditProfiles<T extends { performed_by?: string | null }>(
  client: SupabaseClient,
  rows: T[]
): Promise<Array<T & { performed_by_profile: Omit<AuditProfile, "id"> | null }>> {
  const ids = [...new Set(rows.map((row) => row.performed_by).filter(Boolean))] as string[];

  const byId = new Map<string, Omit<AuditProfile, "id">>();
  if (ids.length > 0) {
    const { data } = await client
      .from("profiles")
      .select("id, full_name, email, role, map_id")
      .in("id", ids);

    for (const profile of (data ?? []) as AuditProfile[]) {
      byId.set(profile.id, {
        full_name: profile.full_name,
        email: profile.email,
        role: profile.role,
        map_id: profile.map_id,
      });
    }
  }

  return rows.map((row) => ({
    ...row,
    performed_by_profile: row.performed_by ? byId.get(row.performed_by) ?? null : null,
  }));
}
