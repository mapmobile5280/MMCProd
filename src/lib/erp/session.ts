import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { defaultErpRole, isErpRole, ERP_ROLE_LABELS, type ErpRole } from "./rbac";

/**
 * Identity for the ERP area inside Admin Tools.
 *
 * The console session already proves who the user is, so the ERP does not ask
 * for a second login. The ERP role comes from `erp_user_credentials` when the
 * user has a credential row, and otherwise from their existing console role, so
 * a new manager can open the terminal before anyone assigns them a PIN.
 *
 * The employee number and PIN in that row are what a dedicated POS terminal
 * sign-on would use; they are managed here, and the PIN is never returned.
 */

export interface ErpIdentity {
  userId: string;
  name: string;
  email: string;
  employeeNumber: string;
  role: ErpRole;
  roleLabel: string;
  store: string;
  active: boolean;
  hasPin: boolean;
}

const STORE_CODES = ["DEN", "LKW", "AUR", "WST"];

export async function resolveErpIdentity(user: {
  id: string;
  email?: string | null;
}): Promise<ErpIdentity | null> {
  const [{ data: profile }, { data: credential }] = await Promise.all([
    supabaseAdmin.from("profiles").select("full_name, email, role").eq("id", user.id).maybeSingle(),
    supabaseAdmin
      .from("erp_user_credentials")
      .select("employee_number, store_code, erp_role, erp_active, pin_hash")
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  const role = isErpRole(credential?.erp_role)
    ? credential!.erp_role
    : defaultErpRole(profile?.role);

  if (!role) return null;

  return {
    userId: user.id,
    name: profile?.full_name ?? user.email ?? "Staff",
    email: profile?.email ?? user.email ?? "",
    employeeNumber: credential?.employee_number ?? "0000",
    role,
    roleLabel: ERP_ROLE_LABELS[role],
    store: STORE_CODES.includes(credential?.store_code ?? "")
      ? credential!.store_code
      : "DEN",
    active: credential?.erp_active !== false,
    hasPin: Boolean(credential?.pin_hash),
  };
}

/** scrypt keeps a stolen table from yielding PINs quickly. */
export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPin(pin: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hash] = parts;
  const given = scryptSync(pin, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const DIGITS_ONLY = /^\d{3,12}$/;

/** A short, stable fingerprint used only in logs, never as a credential. */
export function terminalTag(userId: string): string {
  const key = process.env.TECH_SESSION_SECRET ?? process.env.BETTER_AUTH_SECRET ?? "erp";
  return createHmac("sha256", key).update(userId).digest("hex").slice(0, 8);
}
