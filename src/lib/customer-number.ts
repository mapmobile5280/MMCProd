import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Reads the customer number a profile already has.
 *
 * Customer numbers are minted by the profiles protocol (the handle_new_user
 * trigger: C-YYMMDD-XXXXXX) when the auth user is created. Application code
 * never generates one, and tech `map_id` values are a separate identifier with
 * their own assignment path in staff management.
 *
 * Guests have no profile, so there is nothing to read and the booking keeps a
 * null customer number rather than inventing one.
 */
export async function getCustomerNumber(
  client: SupabaseClient,
  userId?: string | null
): Promise<string | null> {
  if (!userId) return null;

  const { data } = await client
    .from('profiles')
    .select('customer_number')
    .eq('id', userId)
    .maybeSingle();

  return data?.customer_number ?? null;
}
