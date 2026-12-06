import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Prompt values for the ERP entry forms: products, vendors, customers and open
 * purchase orders. Read-only, staff-only, and scoped to the fields the form
 * actually asks for.
 */
export async function GET(request: Request) {
  const auth = await requireStaff(request);
  if ("response" in auth) return auth.response;

  const url = new URL(request.url);
  const type = url.searchParams.get("type") ?? "product";
  const q = (url.searchParams.get("q") ?? "").replace(/[%_,]/g, "").trim();

  let items: { code: string; label: string }[] = [];

  if (type === "vendor") {
    let query = supabaseAdmin.from("erp_vendors").select("code, name").order("code").limit(25);
    if (q) query = query.or(`code.ilike.%${q}%,name.ilike.%${q}%`);
    const { data } = await query;
    items = (data ?? []).map((row) => ({ code: row.code, label: row.name }));
  } else if (type === "customer") {
    let query = supabaseAdmin.from("erp_customers").select("name, phone").order("name").limit(25);
    if (q) query = query.or(`name.ilike.%${q}%,phone.ilike.%${q}%`);
    const { data } = await query;
    items = (data ?? []).map((row) => ({ code: row.name, label: row.phone ?? "" }));
  } else if (type === "po") {
    let query = supabaseAdmin
      .from("erp_purchase_orders")
      .select("po_number, vendor_code, status")
      .neq("status", "CLOSED")
      .order("created_at", { ascending: false })
      .limit(25);
    if (q) query = query.ilike("po_number", `%${q}%`);
    const { data } = await query;
    items = (data ?? []).map((row) => ({ code: row.po_number, label: `${row.vendor_code} · ${row.status}` }));
  } else {
    let query = supabaseAdmin
      .from("erp_inventory")
      .select("product_code, description, retail_price")
      .order("product_code")
      .limit(25);
    if (q) query = query.or(`product_code.ilike.%${q}%,description.ilike.%${q}%`);
    const { data } = await query;
    items = (data ?? []).map((row) => ({
      code: row.product_code,
      label: `${row.description ?? ""} · $${Number(row.retail_price ?? 0).toFixed(2)}`,
    }));
  }

  return NextResponse.json({ items });
}
