/**
 * Matching rules for adopting guest orders into an account.
 *
 * Only ever called with the email from a verified session: the caller proves
 * ownership with a magic link, never by typing an address. Comparison is exact
 * after trimming and lower-casing, so `%` and `_` in an address behave as
 * characters rather than SQL wildcards.
 */
export interface GuestOrderRow {
  id: string;
  user_id?: string | null;
  customer_email?: string | null;
}

export function normalizeEmail(value?: string | null): string {
  return (value ?? '').trim().toLowerCase();
}

export function claimableGuestOrderIds(rows: GuestOrderRow[], verifiedEmail: string): string[] {
  const target = normalizeEmail(verifiedEmail);
  if (!target) return [];

  return rows
    .filter((row) => !row.user_id && normalizeEmail(row.customer_email) === target)
    .map((row) => row.id);
}
