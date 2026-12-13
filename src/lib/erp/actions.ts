import { supabaseAdmin } from "@/lib/supabase-admin";
import { stripe, stripeGatewayBlocked, stripeMode } from "@/lib/stripe";
import { canOpenErpSection, canOverride, type ErpRole } from "./rbac";
import { hashPin } from "./session";
import { defaultErpRole, isErpRole } from "./rbac";
import type { ErpSessionLike } from "./screens";

/**
 * Writes from the terminal. Every action names the screen that owns it, so the
 * same role check that filters the menu also guards the write: a salesperson
 * cannot post a POS invoice by calling the API directly with 8.1.
 */

export interface ErpActionResult {
  tone: "info" | "error" | "success";
  text: string;
}

interface ActionContext {
  session: ErpSessionLike;
  fields: Record<string, string>;
}

const digits = (value: string | undefined, fallback = "") => (value ?? "").replace(/[^\d]/g, "") || fallback;
const num = (value: string | undefined, fallback = 0) => {
  // An empty field means "use the default", not "zero": a blank unit price on
  // a POS line has to fall back to retail rather than post a free item.
  if (value == null || value.trim() === "") return fallback;
  const parsed = Number(value.replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(parsed) ? parsed : fallback;
};

function stamp(prefix: string): string {
  const now = new Date();
  const date = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  return `${prefix}${date}${String(now.getTime()).slice(-5)}`;
}

export async function logErpAudit(input: {
  session: ErpSessionLike;
  action: string;
  screen: string;
  detail?: string;
}): Promise<void> {
  try {
    await supabaseAdmin.from("erp_audit_logs").insert({
      user_id: input.session.sub,
      employee_number: input.session.emp,
      store_code: input.session.store,
      action: input.action,
      screen: input.screen,
      detail: input.detail ?? null,
    });
  } catch {
    // Auditing must never break the operation it is recording.
  }
}

/** Website catalog rows are addressed as SITE-<product id> by erp_catalog_view. */
const SITE_PREFIX = "SITE-";

async function findInventory(productCode: string) {
  if (productCode.startsWith(SITE_PREFIX)) {
    const { data } = await supabaseAdmin
      .from("products")
      .select("id, name, price, stock_quantity")
      .eq("id", productCode.slice(SITE_PREFIX.length))
      .maybeSingle();
    if (!data) return null;
    return {
      id: data.id,
      product_code: productCode,
      description: data.name ?? productCode,
      cost: 0,
      retail_price: data.price,
      map_price: data.price,
      stock_by_store: { DEN: { on_hand: Number(data.stock_quantity ?? 0) } },
      source: "SITE",
    } as Record<string, unknown> & {
      product_code: string;
      description?: string;
      cost?: number;
      retail_price?: number;
      map_price?: number;
      stock_by_store?: Record<string, { on_hand?: number; committed?: number; on_order?: number }>;
    };
  }

  const { data } = await supabaseAdmin
    .from("erp_inventory")
    .select("*")
    .eq("product_code", productCode)
    .maybeSingle();
  return data as
    | (Record<string, unknown> & {
        product_code: string;
        description?: string;
        cost?: number;
        retail_price?: number;
        map_price?: number;
        stock_by_store?: Record<string, { on_hand?: number; committed?: number; on_order?: number }>;
      })
    | null;
}

export async function adjustStock(
  productCode: string,
  store: string,
  delta: { on_hand?: number; committed?: number; on_order?: number }
) {
  if (productCode.startsWith(SITE_PREFIX)) {
    const id = productCode.slice(SITE_PREFIX.length);
    const { data } = await supabaseAdmin.from("products").select("stock_quantity").eq("id", id).maybeSingle();
    const next = Math.max(0, Number(data?.stock_quantity ?? 0) + (delta.on_hand ?? 0));
    await supabaseAdmin
      .from("products")
      .update({ stock_quantity: next, updated_at: new Date().toISOString() })
      .eq("id", id);
    return { id, product_code: productCode, stock_by_store: { [store]: { on_hand: next } } };
  }

  const item = await findInventory(productCode);
  if (!item) return null;

  const byStore = { ...(item.stock_by_store ?? {}) } as Record<
    string,
    { on_hand?: number; committed?: number; on_order?: number }
  >;
  const current = { on_hand: 0, committed: 0, on_order: 0, ...(byStore[store] ?? {}) };
  byStore[store] = {
    on_hand: Math.max(0, Number(current.on_hand) + (delta.on_hand ?? 0)),
    committed: Math.max(0, Number(current.committed) + (delta.committed ?? 0)),
    on_order: Math.max(0, Number(current.on_order) + (delta.on_order ?? 0)),
  };

  const onHandTotal = Object.values(byStore).reduce((sum, entry) => sum + Number(entry.on_hand ?? 0), 0);
  await supabaseAdmin
    .from("erp_inventory")
    .update({ stock_by_store: byStore, on_hand: onHandTotal, updated_at: new Date().toISOString() })
    .eq("id", item.id);

  return { ...item, stock_by_store: byStore };
}

async function taxRateFor(productCode: string): Promise<number> {
  const { data } = await supabaseAdmin
    .from("erp_product_codes")
    .select("taxable, tax_override_pct")
    .eq("code", productCode.replace(/\d+$/, ""))
    .maybeSingle();
  if (data?.tax_override_pct != null) return Number(data.tax_override_pct);
  if (data && data.taxable === false) return 0;
  return 8.31;
}

async function saleCreate({ session, fields }: ActionContext): Promise<ErpActionResult> {
  const productCode = (fields.product_code ?? fields.sku ?? "").trim().toUpperCase();
  const qty = Math.max(1, Math.round(num(fields.qty, 1)));
  if (!productCode) return { tone: "error", text: "CPF0001 - Product code is required." };

  const item = await findInventory(productCode);
  if (!item) return { tone: "error", text: `CPF4101 - Item ${productCode} not found in the item master.` };

  const unitPrice = num(fields.unit_price, Number(item.retail_price ?? 0));
  const lineTotal = unitPrice * qty;
  const rate = await taxRateFor(productCode);
  const tax = Number(((lineTotal * rate) / 100).toFixed(2));
  const total = Number((lineTotal + tax).toFixed(2));
  // Counter entry can park the sale instead of taking money now. The parked
  // ticket keeps the same money and reserves the part, so the item cannot be
  // sold off the shelf while the customer thinks it over.
  if ((fields.post_mode ?? "POST INVOICE").toUpperCase().startsWith("HOLD")) {
    const created = await insertHeldTicket({
      session,
      status: "HELD",
      customer: (fields.customer_name ?? "WALK-IN").trim() || "WALK-IN",
      phone: fields.customer_phone ?? null,
      vehicle: fields.vehicle_ymm ?? null,
      items: [
        {
          product_code: productCode,
          description: item.description ?? productCode,
          qty,
          unit_price: unitPrice,
          line_total: lineTotal,
          cost: Number(item.cost ?? 0),
          tax_rate: rate,
          tax,
        },
      ],
    });
    if (!created.holdNumber) return { tone: "error", text: created.error ?? "CPF9898 - The ticket could not be held." };

    await adjustStock(productCode, session.store, { committed: qty });
    await logErpAudit({ session, action: "HOLD_CREATE", screen: "1.1", detail: `${created.holdNumber} ${productCode} x${qty} $${total}` });
    return {
      tone: "success",
      text: `Ticket ${created.holdNumber} held: ${qty} x ${productCode} for ${fields.customer_name || "WALK-IN"}, $${total.toFixed(2)}. Recall it from 1.2 to finish the sale.`,
    };
  }

  const grossProfit = Number(((unitPrice - Number(item.cost ?? 0)) * qty).toFixed(2));
  const invoiceNumber = stamp("S");
  const tender = (fields.tender ?? "CARD").toUpperCase();

  const { data: sale, error } = await supabaseAdmin
    .from("erp_sales")
    .insert({
      invoice_number: invoiceNumber,
      store_code: session.store,
      user_id: session.sub,
      employee_number: session.emp,
      customer_name: (fields.customer_name ?? "WALK-IN").trim() || "WALK-IN",
      customer_phone: fields.customer_phone ?? null,
      vehicle_ymm: fields.vehicle_ymm ?? null,
      subtotal: lineTotal,
      tax,
      total,
      gross_profit: grossProfit,
      tender,
      status: "POSTED",
    })
    .select("id")
    .single();

  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  await supabaseAdmin.from("erp_sale_items").insert({
    sale_id: sale.id,
    invoice_number: invoiceNumber,
    product_code: productCode,
    description: item.description ?? productCode,
    qty,
    unit_price: unitPrice,
    line_total: lineTotal,
    cost: item.cost ?? 0,
  });

  await adjustStock(productCode, session.store, { on_hand: -qty });
  await logErpAudit({ session, action: "SALE_POST", screen: "1.1", detail: `${invoiceNumber} ${productCode} x${qty} $${total}` });

  return {
    tone: "success",
    text: `Invoice ${invoiceNumber} posted. ${qty} x ${productCode} = $${lineTotal.toFixed(2)} + tax $${tax.toFixed(2)} = $${total.toFixed(2)} (${tender}).`,
  };
}

async function specialOrderCreate({ session, fields }: ActionContext): Promise<ErpActionResult> {
  const productCode = (fields.product_code ?? "").trim().toUpperCase();
  if (!productCode) return { tone: "error", text: "CPF0001 - Product code is required." };

  const item = await findInventory(productCode);
  const qty = Math.max(1, Math.round(num(fields.qty, 1)));
  const deposit = num(fields.deposit_paid, 0);
  const price = num(fields.unit_price, Number(item?.retail_price ?? 0)) * qty;
  const specNumber = stamp("SP");

  const { error } = await supabaseAdmin.from("erp_special_orders").insert({
    spec_number: specNumber,
    status: "OPEN",
    type: (fields.type ?? "SPECIAL").toUpperCase(),
    origin: (fields.origin ?? "STORE").toUpperCase(),
    customer_name: fields.customer_name ?? "WALK-IN",
    customer_phone: fields.customer_phone ?? null,
    product_code: productCode,
    vendor_code: (fields.vendor_code ?? item?.vendor_code ?? "KEN").toString().toUpperCase(),
    qty,
    deposit_paid: deposit,
    balance_due: Number(Math.max(0, price - deposit).toFixed(2)),
    store_code: session.store,
    employee_number: session.emp,
    linked_po_number: fields.linked_po_number ?? null,
  });

  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  await adjustStock(productCode, session.store, { committed: qty });
  await logErpAudit({ session, action: "SPECIAL_ORDER", screen: "1.4", detail: `${specNumber} ${productCode} x${qty}` });

  return {
    tone: "success",
    text: `Special order ${specNumber} opened. Deposit $${deposit.toFixed(2)}, balance $${Math.max(0, price - deposit).toFixed(2)}.`,
  };
}

async function poCreate({ session, fields }: ActionContext): Promise<ErpActionResult> {
  const vendorCode = (fields.vendor_code ?? "KEN").toUpperCase();
  const productCode = (fields.product_code ?? "").trim().toUpperCase();
  const qty = Math.max(1, Math.round(num(fields.qty, 1)));
  if (!productCode) return { tone: "error", text: "CPF0001 - Product code is required." };

  const item = await findInventory(productCode);
  const unitCost = num(fields.unit_cost, Number(item?.cost ?? 0));
  const poNumber = stamp("PO");
  const poType = (fields.po_type ?? "PO").toUpperCase();
  const costing = (fields.costing ?? "CE").toUpperCase();

  const { error } = await supabaseAdmin.from("erp_purchase_orders").insert({
    po_number: poNumber,
    vendor_code: vendorCode,
    po_type: poType,
    costing_method: costing,
    status: "OPEN",
    transmit_status: "PENDING",
    store_code: session.store,
    employee_number: session.emp,
    product_code: productCode,
    qty,
    unit_cost: unitCost,
    total: Number((unitCost * qty).toFixed(2)),
    subtotal: Number((unitCost * qty).toFixed(2)),
  });

  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  await adjustStock(productCode, session.store, { on_order: qty });
  await logErpAudit({ session, action: "PO_CREATE", screen: "12.1", detail: `${poNumber} ${vendorCode} ${productCode} x${qty}` });

  return {
    tone: "success",
    text: `${poType} ${poNumber} created for ${vendorCode}: ${productCode} x${qty} at $${unitCost.toFixed(2)} (${costing}).`,
  };
}

async function receivePo({ session, fields }: ActionContext): Promise<ErpActionResult> {
  const poNumber = (fields.po_number ?? "").trim().toUpperCase();
  const entered = fields.qty?.trim() ? Math.round(num(fields.qty)) : 0;
  if (!poNumber) return { tone: "error", text: "CPF0001 - PO number is required." };

  const { data: po } = await supabaseAdmin
    .from("erp_purchase_orders")
    .select("*")
    .eq("po_number", poNumber)
    .maybeSingle();

  if (!po) return { tone: "error", text: `CPF4101 - Purchase order ${poNumber} not found.` };

  // A blank quantity receives the outstanding PO quantity.
  const receivedQty = entered > 0 ? entered : Number(po.qty ?? 0);
  const batchNumber = stamp("RB");
  const productCode = String(po.product_code ?? "");

  const { error } = await supabaseAdmin.from("erp_receiving_batches").insert({
    batch_number: batchNumber,
    po_number: poNumber,
    vendor_code: po.vendor_code,
    store_code: session.store,
    product_code: productCode,
    qty_received: receivedQty,
    bin_location: fields.bin ?? null,
    received_by: session.emp,
    variance: receivedQty - Number(po.qty ?? 0),
  });

  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  await supabaseAdmin.from("erp_purchase_orders").update({ status: "RECEIVED" }).eq("po_number", poNumber);
  if (productCode) await adjustStock(productCode, session.store, { on_hand: receivedQty, on_order: -receivedQty });

  // A receiving batch for a special-order part raises its reserve slip.
  const { data: reserves } = await supabaseAdmin
    .from("erp_special_orders")
    .select("spec_number, qty")
    .eq("linked_po_number", poNumber);
  for (const reserve of reserves ?? []) {
    await supabaseAdmin
      .from("erp_special_orders")
      .update({ status: "RESERVED" })
      .eq("spec_number", reserve.spec_number);
  }

  await logErpAudit({ session, action: "RECEIVING", screen: "3.4", detail: `${batchNumber} ${poNumber} x${receivedQty}` });

  return {
    tone: "success",
    text: `Receiving batch ${batchNumber} posted: ${productCode} x${receivedQty} to ${fields.bin ?? "BIN"}. ${reserves?.length ?? 0} reserve slip(s) flagged.`,
  };
}

async function credentialSave({ session, fields }: ActionContext): Promise<ErpActionResult> {
  if (session.role !== "ADMIN") return { tone: "error", text: "CPF9802 - 8.1 requires an administrator." };

  const email = (fields.email ?? "").trim().toLowerCase();
  const employeeNumber = digits(fields.employee_number);
  if (!email || !employeeNumber) return { tone: "error", text: "CPF0001 - Staff email and employee number are required." };

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("id, role, email, full_name")
    .eq("email", email)
    .maybeSingle();
  if (!profile) return { tone: "error", text: `CPF4101 - No website profile for ${email}.` };

  const erpRole: ErpRole = isErpRole(fields.erp_role) ? fields.erp_role : defaultErpRole(profile.role) ?? "SALESPERSON";
  const pin = digits(fields.pin);

  const { data: existing } = await supabaseAdmin
    .from("erp_user_credentials")
    .select("id")
    .eq("user_id", profile.id)
    .maybeSingle();

  const payload: Record<string, unknown> = {
    user_id: profile.id,
    employee_number: employeeNumber,
    commission_tier: num(fields.commission_tier, 0),
    store_code: (fields.store_code ?? "DEN").toUpperCase().slice(0, 4),
    erp_role: erpRole,
    erp_active: true,
    updated_at: new Date().toISOString(),
  };
  if (pin) payload.pin_hash = hashPin(pin);

  const { error } = existing
    ? await supabaseAdmin.from("erp_user_credentials").update(payload).eq("id", existing.id)
    : await supabaseAdmin.from("erp_user_credentials").insert(payload);

  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  await logErpAudit({ session, action: "CREDENTIAL_UPDATE", screen: "8.1", detail: `${employeeNumber} ${email} ${erpRole}` });
  return {
    tone: "success",
    text: `Credentials written for ${profile.full_name ?? email}: employee #${employeeNumber}, ${erpRole}, store ${payload.store_code}${pin ? ", PIN updated" : ", PIN unchanged"}.`,
  };
}

async function priceUpdate({ session, fields }: ActionContext): Promise<ErpActionResult> {
  if (!canOverride(session.role)) return { tone: "error", text: "CPF9802 - Pricing changes require a manager." };

  const productCode = (fields.product_code ?? "").trim().toUpperCase();
  if (!productCode) return { tone: "error", text: "CPF0001 - Product code is required." };

  const retail = fields.retail_price ? num(fields.retail_price) : null;
  const map = fields.map_price ? num(fields.map_price) : null;
  if (retail === null && map === null) return { tone: "error", text: "CPF0001 - Enter a retail or MAP price." };

  if (productCode.startsWith(SITE_PREFIX)) {
    if (retail === null) return { tone: "error", text: "CPF0001 - Enter a retail price for a website catalog item." };
    const { error } = await supabaseAdmin
      .from("products")
      .update({ price: retail, updated_at: new Date().toISOString() })
      .eq("id", productCode.slice(SITE_PREFIX.length));
    if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };
    await logErpAudit({
      session,
      action: "PRICE_UPDATE",
      screen: "8.2",
      detail: `${productCode} website retail=${retail}`,
    });
    return { tone: "success", text: `${productCode} website catalog price set to $${retail.toFixed(2)}.` };
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (retail !== null) updates.retail_price = retail;
  if (map !== null) updates.map_price = map;

  const { error } = await supabaseAdmin.from("erp_inventory").update(updates).eq("product_code", productCode);
  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  await logErpAudit({
    session,
    action: "PRICE_UPDATE",
    screen: "8.2",
    detail: `${productCode} retail=${retail ?? "-"} map=${map ?? "-"}`,
  });
  return { tone: "success", text: `${productCode} updated${retail !== null ? `, retail $${retail.toFixed(2)}` : ""}${map !== null ? `, MAP $${map.toFixed(2)}` : ""}.` };
}

async function workorderUpdate({ session, fields }: ActionContext): Promise<ErpActionResult> {
  const workOrder = (fields.work_order_number ?? "").trim().toUpperCase();
  if (!workOrder) return { tone: "error", text: "CPF0001 - Work order number is required." };

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (fields.status) updates.status = fields.status.toUpperCase();
  if (fields.bay) updates.bay = fields.bay;
  if (updates.status === "COMPLETE") updates.completed_at = new Date().toISOString();

  const { error } = await supabaseAdmin.from("erp_work_orders").update(updates).eq("work_order_number", workOrder);
  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  await logErpAudit({ session, action: "WORKORDER_UPDATE", screen: "9.4", detail: `${workOrder} -> ${updates.status ?? ""} bay ${updates.bay ?? ""}` });
  return { tone: "success", text: `Work order ${workOrder} updated${updates.status ? ` to ${updates.status}` : ""}${updates.bay ? `, bay ${updates.bay}` : ""}.` };
}

async function punchToggle({ session, fields }: ActionContext): Promise<ErpActionResult> {
  const intent = (fields.intent ?? "AUTO").toUpperCase();
  const { data: open } = await supabaseAdmin
    .from("erp_time_logs")
    .select("id, clock_in")
    .eq("employee_number", session.emp)
    .is("clock_out", null)
    .order("clock_in", { ascending: false })
    .limit(1)
    .maybeSingle();

  const now = new Date();

  if (open && intent !== "IN") {
    const hours = Number(((now.getTime() - new Date(open.clock_in).getTime()) / 3600000).toFixed(2));
    const { error } = await supabaseAdmin
      .from("erp_time_logs")
      .update({ clock_out: now.toISOString(), hours })
      .eq("id", open.id);
    if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };
    await logErpAudit({ session, action: "PUNCH_OUT", screen: "7.1", detail: `${hours}h` });
    return { tone: "success", text: `Punch out recorded at ${now.toLocaleTimeString()}. Hours this shift: ${hours.toFixed(2)}.` };
  }

  if (!open) {
    const { error } = await supabaseAdmin.from("erp_time_logs").insert({
      user_id: session.sub,
      employee_number: session.emp,
      store_code: session.store,
      clock_in: now.toISOString(),
    });
    if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };
    await logErpAudit({ session, action: "PUNCH_IN", screen: "7.1" });
    return { tone: "success", text: `Punch in recorded at ${now.toLocaleTimeString()} for store ${session.store}.` };
  }

  return { tone: "info", text: "You are already clocked in." };
}

async function rollupRecalc({ session }: ActionContext): Promise<ErpActionResult> {
  if (session.role !== "ADMIN") return { tone: "error", text: "CPF9802 - 15.3 requires an administrator." };

  const { data: inventory, error } = await supabaseAdmin
    .from("erp_inventory")
    .select("id, product_code, vendor_code, section_code, stock_by_store, rolling_sales");
  if (error) return { tone: "error", text: `CPF9898 - ${error.message}` };

  const byProduct = new Map<string, { onHand: number; onOrder: number; cyr: number }>();
  const byVendor = new Map<string, { onHand: number; cyr: number }>();

  for (const item of inventory ?? []) {
    const stores = (item.stock_by_store ?? {}) as Record<string, { on_hand?: number; on_order?: number }>;
    const onHand = Object.values(stores).reduce((sum, entry) => sum + Number(entry.on_hand ?? 0), 0);
    const onOrder = Object.values(stores).reduce((sum, entry) => sum + Number(entry.on_order ?? 0), 0);
    const cyr = Number(((item.rolling_sales ?? {}) as { cyr?: number }).cyr ?? 0);

    const product = byProduct.get(item.product_code) ?? { onHand: 0, onOrder: 0, cyr: 0 };
    byProduct.set(item.product_code, { onHand: product.onHand + onHand, onOrder: product.onOrder + onOrder, cyr: product.cyr + cyr });

    const vendor = byVendor.get(item.vendor_code) ?? { onHand: 0, cyr: 0 };
    byVendor.set(item.vendor_code, { onHand: vendor.onHand + onHand, cyr: vendor.cyr + cyr });

    await supabaseAdmin.from("erp_inventory").update({ on_hand: onHand }).eq("id", item.id);
  }

  for (const [code, totals] of byProduct) {
    await supabaseAdmin
      .from("erp_product_codes")
      .update({ on_hand: totals.onHand, on_order: totals.onOrder, cyr_sales: totals.cyr, updated_at: new Date().toISOString() })
      .eq("code", code);
  }
  for (const [code, totals] of byVendor) {
    await supabaseAdmin
      .from("erp_vendors")
      .update({ on_hand: totals.onHand, cyr_sales: totals.cyr, updated_at: new Date().toISOString() })
      .eq("code", code);
  }

  await logErpAudit({ session, action: "ROLLUP_RECALC", screen: "15.3", detail: `${inventory?.length ?? 0} items` });
  return {
    tone: "success",
    text: `Rollups rebuilt: ${byProduct.size} product codes, ${byVendor.size} vendors, ${inventory?.length ?? 0} items.`,
  };
}

/** A held ticket older than this releases its reserved parts. */
export const HOLD_MAX_AGE_DAYS = 7;

/** Statuses that no screen may work on again. */
export const HOLD_CLOSED_STATUSES = ["CONVERTED", "VOID", "EXPIRED"];

/** Shown when the hold table has not been installed yet. */
export const HOLD_TABLE_MISSING =
  "CPF4131 - File ERP_HELD_TICKETS not found. Apply migrations/2026-12-12_erp_held_tickets.sql.";

function holdTableError(error: { code?: string; message?: string }): string {
  if (error.code === "42P01") return HOLD_TABLE_MISSING;
  if (error.code === "23505") return "CPF4101 - That online booking is already on a live ticket.";
  return `CPF9898 - ${error.message}`;
}

/**
 * Release the parts of tickets nobody came back for.
 *
 * A hold reserves stock. If the customer never returns, that stock must not stay
 * reserved for ever, so a ticket older than HOLD_MAX_AGE_DAYS is marked EXPIRED
 * and its reservation is returned. The sweep is safe to run many times: the
 * status change is conditional, so a ticket is only released once.
 */
export async function expireHeldTickets(store?: string): Promise<{ expired: number; released: number }> {
  const cutoff = new Date(Date.now() - HOLD_MAX_AGE_DAYS * 86400000).toISOString();
  let query = supabaseAdmin
    .from("erp_held_tickets")
    .select("id, hold_number, store_code, items, total, created_at")
    .in("status", ["HELD", "RECALLED"])
    .lt("created_at", cutoff)
    .limit(100);
  if (store) query = query.eq("store_code", store);

  const { data, error } = await query;
  if (error) return { expired: 0, released: 0 };

  let expired = 0;
  let released = 0;
  for (const row of data ?? []) {
    const claim = await claimHold(
      row.id,
      { status: "EXPIRED", recalled_by: null, recalled_at: null },
      { emp: "SYSTEM", manager: true, statuses: ["HELD", "RECALLED"] }
    );
    if (!claim.ok) continue;

    const items = (Array.isArray(row.items) ? row.items : []) as HoldLine[];
    released += await releaseReservation(items, String(row.store_code));
    await supabaseAdmin.from("erp_audit_logs").insert({
      user_id: null,
      employee_number: "SYSTEM",
      store_code: row.store_code,
      action: "HOLD_EXPIRED",
      screen: "1.2",
      detail: `${row.hold_number} ${HOLD_MAX_AGE_DAYS}d $${Number(row.total ?? 0).toFixed(2)}`,
    });
    expired += 1;
  }

  return { expired, released };
}

interface HoldLine {
  product_code: string;
  description: string;
  qty: number;
  unit_price: number;
  line_total: number;
  cost: number;
  tax_rate: number;
  tax: number;
}

interface HeldTicket {
  id: string;
  hold_number: string;
  store_code: string;
  status: string;
  customer_name: string | null;
  customer_phone: string | null;
  vehicle_ymm: string | null;
  booking_id: string | null;
  items: HoldLine[];
  subtotal: number;
  tax: number;
  total: number;
  note: string | null;
  recalled_by: string | null;
  invoice_number: string | null;
}

function holdTotals(items: HoldLine[]) {
  const subtotal = Number(items.reduce((sum, line) => sum + line.line_total, 0).toFixed(2));
  const tax = Number(items.reduce((sum, line) => sum + line.tax, 0).toFixed(2));
  return { subtotal, tax, total: Number((subtotal + tax).toFixed(2)) };
}

/**
 * Write one hold row only if it still matches the status, and the operator,
 * that the caller read a moment ago. A false answer means another counter
 * changed the ticket first, so the caller must not touch stock.
 */
async function claimHold(
  holdId: string,
  patch: Record<string, unknown>,
  opts: { emp: string; manager: boolean; statuses?: string[]; ownOnly?: boolean }
): Promise<{ ok: boolean; error?: string }> {
  let query = supabaseAdmin
    .from("erp_held_tickets")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", holdId);
  if (opts.statuses?.length) query = query.in("status", opts.statuses);
  if (opts.ownOnly && !opts.manager) query = query.eq("recalled_by", opts.emp);
  const { data, error } = await query.select("id");
  if (error) return { ok: false, error: `CPF9898 - ${error.message}` };
  return { ok: Boolean(data?.length) };
}

/** Give the reserved parts of a ticket back to stock. Returns the pieces freed. */
async function releaseReservation(items: HoldLine[], store: string): Promise<number> {
  let released = 0;
  for (const line of items) {
    const qty = Number(line.qty ?? 0);
    if (qty <= 0) continue;
    await adjustStock(line.product_code, store, { committed: -qty });
    released += qty;
  }
  return released;
}

/** Insert a held ticket. The caller reserves the parts of its lines. */
async function insertHeldTicket(input: {
  session: ErpSessionLike;
  status: "HELD" | "RECALLED";
  customer: string;
  phone?: string | null;
  vehicle?: string | null;
  booking?: { id: string; ref: string } | null;
  items: HoldLine[];
  note?: string | null;
}): Promise<{ holdNumber: string | null; error: string | null }> {
  const holdNumber = stamp("HT");
  const totals = holdTotals(input.items);
  const recalled = input.status === "RECALLED";
  const { error } = await supabaseAdmin.from("erp_held_tickets").insert({
    hold_number: holdNumber,
    store_code: input.session.store,
    status: input.status,
    user_id: input.session.sub,
    employee_number: input.session.emp,
    customer_name: input.customer,
    customer_phone: input.phone ?? null,
    vehicle_ymm: input.vehicle ?? null,
    booking_id: input.booking?.id ?? null,
    booking_ref: input.booking?.ref ?? null,
    items: input.items,
    subtotal: totals.subtotal,
    tax: totals.tax,
    total: totals.total,
    note: input.note ?? null,
    recalled_by: recalled ? input.session.emp : null,
    recalled_at: recalled ? new Date().toISOString() : null,
  });
  if (error) return { holdNumber: null, error: holdTableError(error) };
  return { holdNumber, error: null };
}

async function findHold(holdNumber: string): Promise<HeldTicket | null> {
  const { data } = await supabaseAdmin
    .from("erp_held_tickets")
    .select("*")
    .eq("hold_number", holdNumber)
    .maybeSingle();
  if (!data) return null;
  const record = data as Record<string, unknown>;
  return {
    ...(record as unknown as HeldTicket),
    items: Array.isArray(record.items) ? (record.items as HoldLine[]) : [],
    subtotal: Number(record.subtotal ?? 0),
    tax: Number(record.tax ?? 0),
    total: Number(record.total ?? 0),
  };
}

/**
 * 1.2 Recall / Hold Open Ticket.
 *
 * One held ticket is worked by one operator at a time: RECALL locks it, so two
 * reps cannot post the same ticket twice. A manager can take over or release
 * another operator's ticket. Releasing, voiding and converting all settle the
 * reserved quantity that was taken from stock when the ticket was parked.
 */
async function holdTicket({ session, fields }: ActionContext): Promise<ErpActionResult> {
  const action = (fields.action ?? "RECALL").toUpperCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const holdNumber = (fields.hold_number ?? "").trim().toUpperCase();
  const bookingRef = (fields.booking_ref ?? "").trim();
  const manager = canOverride(session.role);

  if (action === "PULL BOOKING" || (!holdNumber && bookingRef)) {
    if (!bookingRef) return { tone: "error", text: "CPF0001 - Enter or click an online booking to pull it in." };
    const { data: booking } = await supabaseAdmin
      .from("bookings")
      .select("id, customer_legal_name, customer_number, vehicle_year, vehicle_make, vehicle_model, status")
      .eq("id", bookingRef)
      .maybeSingle();
    if (!booking) return { tone: "error", text: `CPF4101 - Booking ${bookingRef} not found.` };
    if (["cancelled", "canceled", "completed", "complete", "refunded"].includes(String(booking.status ?? "").toLowerCase())) {
      return { tone: "error", text: `CPF4101 - Booking ${bookingRef} is ${booking.status} and cannot be pulled to the counter.` };
    }

    const { data: existing } = await supabaseAdmin
      .from("erp_held_tickets")
      .select("hold_number")
      .eq("booking_id", booking.id)
      .in("status", ["HELD", "RECALLED"])
      .limit(1)
      .maybeSingle();
    if (existing) return { tone: "info", text: `Booking ${bookingRef} is already on ticket ${existing.hold_number}.` };

    const vehicle = [booking.vehicle_year, booking.vehicle_make, booking.vehicle_model].filter(Boolean).join(" ");
    const created = await insertHeldTicket({
      session,
      status: "RECALLED",
      customer: booking.customer_legal_name ?? "Customer",
      phone: booking.customer_number ?? null,
      vehicle: vehicle || null,
      booking: { id: booking.id, ref: bookingRef },
      items: [],
      note: fields.note ?? null,
    });
    if (!created.holdNumber) return { tone: "error", text: created.error ?? "CPF9898 - The booking could not be pulled in." };

    await logErpAudit({ session, action: "HOLD_PULL_BOOKING", screen: "1.2", detail: `${created.holdNumber} booking ${bookingRef}` });
    return {
      tone: "success",
      text: `Booking ${bookingRef} pulled onto ticket ${created.holdNumber} for ${booking.customer_legal_name ?? "the customer"}. Add lines with ADD LINE, then CONVERT to post the invoice.`,
    };
  }

  if (!holdNumber) return { tone: "error", text: "CPF0001 - Enter or click a held ticket number." };

  const hold = await findHold(holdNumber);
  if (!hold) return { tone: "error", text: `CPF4101 - Ticket ${holdNumber} was not found.` };
  if (hold.store_code !== session.store && !manager) {
    return { tone: "error", text: `CPF9802 - Ticket ${holdNumber} belongs to store ${hold.store_code}.` };
  }
  if (HOLD_CLOSED_STATUSES.includes(hold.status)) {
    const reason =
      hold.status === "EXPIRED"
        ? "expired after 7 days and its parts went back to stock. Start a new sale."
        : `is ${hold.status}${hold.invoice_number ? ` (invoice ${hold.invoice_number})` : ""}.`;
    return { tone: "error", text: `CPF4101 - Ticket ${holdNumber} ${reason}` };
  }

  const mine = String(hold.recalled_by ?? "") === session.emp;
  if (!["RECALL", "RELEASE", "ADD LINE", "CONVERT", "VOID"].includes(action)) {
    return { tone: "error", text: `CPF0006 - Action ${action} is not valid on screen 1.2.` };
  }

  if (action === "RECALL") {
    if (hold.status === "RECALLED" && !mine && !manager) {
      return { tone: "error", text: `CPF9802 - Ticket ${holdNumber} is recalled by employee #${hold.recalled_by}. Ask a manager to release it.` };
    }
    // Conditional on the ticket still being free: two operators pressing
    // RECALL at the same moment must not both end up holding it.
    const claim = await claimHold(
      hold.id,
      { status: "RECALLED", recalled_by: session.emp, recalled_at: new Date().toISOString() },
      { emp: session.emp, manager, statuses: mine || manager ? ["HELD", "RECALLED"] : ["HELD"] }
    );
    if (claim.error) return { tone: "error", text: claim.error };
    if (!claim.ok) {
      return { tone: "error", text: `CPF4101 - Ticket ${holdNumber} was taken by another operator a moment ago. Refresh the queue and pick another ticket.` };
    }
    await logErpAudit({ session, action: "HOLD_RECALL", screen: "1.2", detail: `${holdNumber} ${hold.items.length} line(s) $${hold.total.toFixed(2)}` });
    return {
      tone: "success",
      text: `Ticket ${holdNumber} is on your counter: ${hold.items.length} line(s), $${hold.total.toFixed(2)}${hold.booking_id ? ", linked to an online booking" : ""}. Add lines or CONVERT to post the invoice.`,
    };
  }

  if (action === "RELEASE") {
    if (hold.status === "HELD") return { tone: "info", text: `Ticket ${holdNumber} is already in the hold queue.` };
    if (!mine && !manager) {
      return { tone: "error", text: `CPF9802 - Ticket ${holdNumber} is not on your counter${hold.recalled_by ? ` (employee #${hold.recalled_by})` : ""}.` };
    }
    const claim = await claimHold(
      hold.id,
      { status: "HELD", recalled_by: null, recalled_at: null },
      { emp: session.emp, manager, statuses: ["RECALLED"], ownOnly: true }
    );
    if (claim.error) return { tone: "error", text: claim.error };
    if (!claim.ok) return { tone: "error", text: `CPF4101 - Ticket ${holdNumber} is no longer recalled by you. Refresh the queue.` };
    await logErpAudit({ session, action: "HOLD_RELEASE", screen: "1.2", detail: holdNumber });
    return { tone: "success", text: `Ticket ${holdNumber} is back in the hold queue.` };
  }

  if (action === "ADD LINE") {
    if (hold.status !== "RECALLED" || (!mine && !manager)) {
      return { tone: "error", text: `CPF9802 - Recall ticket ${holdNumber} first; a recalled ticket can only be changed by the operator who holds it.` };
    }
    const productCode = (fields.product_code ?? "").trim().toUpperCase();
    if (!productCode) return { tone: "error", text: "CPF0001 - Product code is required for ADD LINE." };
    const item = await findInventory(productCode);
    if (!item) return { tone: "error", text: `CPF4101 - Item ${productCode} not found in the item master.` };

    const qty = Math.max(1, Math.round(num(fields.qty, 1)));
    const unitPrice = num(fields.unit_price, Number(item.retail_price ?? 0));
    const lineTotal = Number((unitPrice * qty).toFixed(2));
    const rate = await taxRateFor(productCode);
    const lineTax = Number(((lineTotal * rate) / 100).toFixed(2));
    const lines: HoldLine[] = [
      ...hold.items,
      {
        product_code: productCode,
        description: String(item.description ?? productCode),
        qty,
        unit_price: unitPrice,
        line_total: lineTotal,
        cost: Number(item.cost ?? 0),
        tax_rate: rate,
        tax: lineTax,
      },
    ];
    const totals = holdTotals(lines);

    const claim = await claimHold(
      hold.id,
      { items: lines, ...totals },
      { emp: session.emp, manager, statuses: ["RECALLED"], ownOnly: true }
    );
    if (claim.error) return { tone: "error", text: claim.error };
    if (!claim.ok) return { tone: "error", text: `CPF4101 - Ticket ${holdNumber} was released or taken by another operator. Recall it again before you add a line.` };

    await adjustStock(productCode, session.store, { committed: qty });
    await logErpAudit({ session, action: "HOLD_ADD_LINE", screen: "1.2", detail: `${holdNumber} ${productCode} x${qty} $${lineTotal}` });
    return {
      tone: "success",
      text: `Line added to ${holdNumber}: ${qty} x ${productCode} = $${lineTotal.toFixed(2)}. Ticket total is now $${totals.total.toFixed(2)} on ${lines.length} line(s).`,
    };
  }

  if (action === "VOID") {
    if (!mine && !manager) {
      return { tone: "error", text: `CPF9802 - Ticket ${holdNumber} is recalled by employee #${hold.recalled_by}; only a manager can void it.` };
    }
    // Claim the void before the stock comes back, so a second press cannot
    // release the same reservation twice.
    const claim = await claimHold(
      hold.id,
      { status: "VOID", recalled_by: null, recalled_at: null },
      { emp: session.emp, manager, statuses: ["HELD", "RECALLED"], ownOnly: true }
    );
    if (claim.error) return { tone: "error", text: claim.error };
    if (!claim.ok) return { tone: "error", text: `CPF4101 - Ticket ${holdNumber} was already voided or posted by another operator.` };

    const released = await releaseReservation(hold.items, hold.store_code);
    await logErpAudit({ session, action: "HOLD_VOID", screen: "1.2", detail: `${holdNumber} $${hold.total.toFixed(2)}` });
    return { tone: "success", text: `Ticket ${holdNumber} voided. ${released} reserved piece(s) released back to stock.` };
  }

  // CONVERT: post the held ticket as a real invoice.
  if (hold.status !== "RECALLED" || (!mine && !manager)) {
    return { tone: "error", text: `CPF9802 - Recall ticket ${holdNumber} first; it can only be posted by the operator who holds it.` };
  }
  if (!hold.items.length) {
    return { tone: "error", text: `CPF0001 - Ticket ${holdNumber} has no lines. Use ADD LINE before CONVERT.` };
  }

  const invoiceNumber = stamp("S");
  const tender = (fields.tender ?? "CARD").toUpperCase();
  const grossProfit = Number(hold.items.reduce((sum, line) => sum + (line.unit_price - line.cost) * line.qty, 0).toFixed(2));

  // Claim the ticket before the invoice is written. A double press or a second
  // operator then gets a clear answer instead of a duplicate invoice.
  const claim = await claimHold(
    hold.id,
    { status: "CONVERTED", invoice_number: invoiceNumber },
    { emp: session.emp, manager, statuses: ["RECALLED"], ownOnly: true }
  );
  if (claim.error) return { tone: "error", text: claim.error };
  if (!claim.ok) {
    return { tone: "error", text: `CPF4101 - Ticket ${holdNumber} was already posted by another operator. Refresh the queue.` };
  }

  const { data: sale, error: saleError } = await supabaseAdmin
    .from("erp_sales")
    .insert({
      invoice_number: invoiceNumber,
      store_code: session.store,
      user_id: session.sub,
      employee_number: session.emp,
      customer_name: hold.customer_name ?? "WALK-IN",
      customer_phone: hold.customer_phone ?? null,
      vehicle_ymm: hold.vehicle_ymm ?? null,
      subtotal: hold.subtotal,
      tax: hold.tax,
      total: hold.total,
      gross_profit: grossProfit,
      tender,
      status: "POSTED",
    })
    .select("id")
    .single();
  if (saleError) {
    // Put the ticket back on the counter. The stock was not touched yet.
    await claimHold(hold.id, { status: "RECALLED", invoice_number: null }, { emp: session.emp, manager: true });
    return { tone: "error", text: `CPF9898 - ${saleError.message}` };
  }

  for (const line of hold.items) {
    await supabaseAdmin.from("erp_sale_items").insert({
      sale_id: sale.id,
      invoice_number: invoiceNumber,
      product_code: line.product_code,
      description: line.description,
      qty: line.qty,
      unit_price: line.unit_price,
      line_total: line.line_total,
      cost: line.cost,
    });
    await adjustStock(line.product_code, session.store, { on_hand: -line.qty, committed: -line.qty });
  }

  await logErpAudit({ session, action: "HOLD_CONVERT", screen: "1.2", detail: `${holdNumber} -> ${invoiceNumber} $${hold.total.toFixed(2)}` });
  return {
    tone: "success",
    text: `Ticket ${holdNumber} posted as invoice ${invoiceNumber}: ${hold.items.length} line(s), $${hold.total.toFixed(2)} (${tender}). Reserved parts released and stock reduced.`,
  };
}

/** Shown when the return table has not been installed yet. */
export const RETURN_TABLE_MISSING =
  "CPF4131 - File ERP_RETURNS not found. Apply migrations/2026-12-12_erp_returns.sql.";

/** Reasons a part may come back. DEFECTIVE keeps the part out of sellable stock. */
export const RETURN_REASONS = [
  "CUSTOMER CHANGED MIND",
  "WRONG ITEM",
  "DEFECTIVE",
  "DAMAGED IN TRANSIT",
  "PRICE ADJUSTMENT",
  "OTHER",
] as const;

/** How the money goes back. A manager picks one when the return is posted. */
export const RETURN_METHODS = ["ORIGINAL TENDER", "STORE CREDIT"] as const;

/**
 * 1.3 Return / Exchange / Credit Memo.
 *
 * A return is posted line by line against a posted invoice. Only a manager or
 * an administrator may post one: the salesperson asks, the manager signs on and
 * approves. The manager also chooses whether the money goes back on the original
 * tender or onto a store-credit code.
 *
 * The screen cannot refund more than was sold: every posted return for the same
 * invoice line is subtracted before the new quantity is checked, so two presses
 * of the button cannot refund the same part twice.
 */
async function returnProcess({ session, fields }: ActionContext): Promise<ErpActionResult> {
  if (!canOverride(session.role)) {
    return {
      tone: "error",
      text: "CPF9802 - Returns post only after a manager or administrator approves them. Ask a manager to sign on and post the return.",
    };
  }

  const invoiceNumber = (fields.invoice_number ?? "").trim().toUpperCase();
  if (!invoiceNumber) return { tone: "error", text: "CPF0001 - Enter or click an invoice number." };

  const { data: sale, error: saleError } = await supabaseAdmin
    .from("erp_sales")
    .select("invoice_number, store_code, customer_name, subtotal, tax, total, tender, status, stripe_payment_intent_id")
    .eq("invoice_number", invoiceNumber)
    .maybeSingle();
  if (saleError) return { tone: "error", text: `CPF9898 - ${saleError.message}` };
  if (!sale) return { tone: "error", text: `CPF4101 - Invoice ${invoiceNumber} was not found.` };

  const status = String(sale.status ?? "").toUpperCase();
  if (status !== "POSTED") {
    return { tone: "error", text: `CPF4101 - Invoice ${invoiceNumber} is ${status}; only a posted invoice can be returned.` };
  }
  if (String(sale.store_code ?? session.store) !== session.store) {
    return { tone: "error", text: `CPF9802 - Invoice ${invoiceNumber} belongs to store ${sale.store_code}.` };
  }

  const { data: invoiceLines, error: lineError } = await supabaseAdmin
    .from("erp_sale_items")
    .select("product_code, description, qty, unit_price, line_total, cost")
    .eq("invoice_number", invoiceNumber);
  if (lineError) return { tone: "error", text: `CPF9898 - ${lineError.message}` };
  const lines = invoiceLines ?? [];
  if (!lines.length) return { tone: "error", text: `CPF0001 - Invoice ${invoiceNumber} has no lines to return.` };

  const wanted = (fields.product_code ?? "").trim().toUpperCase();
  const productCode = wanted || String(lines[0].product_code ?? "").toUpperCase();
  const line = lines.find((row) => String(row.product_code ?? "").toUpperCase() === productCode);
  if (!line) return { tone: "error", text: `CPF4101 - ${productCode} is not on invoice ${invoiceNumber}.` };

  const soldQty = Math.max(0, Math.round(Number(line.qty ?? 0)));
  const qty = Math.max(1, Math.round(num(fields.qty, 1)));
  if (qty > soldQty) {
    return { tone: "error", text: `CPF4101 - Only ${soldQty} of ${productCode} were sold on invoice ${invoiceNumber}.` };
  }

  const { data: priorRows, error: priorError } = await supabaseAdmin
    .from("erp_returns")
    .select("qty")
    .eq("invoice_number", invoiceNumber)
    .eq("product_code", productCode)
    .eq("status", "POSTED");
  if (priorError) {
    return { tone: "error", text: priorError.code === "42P01" ? RETURN_TABLE_MISSING : `CPF9898 - ${priorError.message}` };
  }
  const alreadyReturned = (priorRows ?? []).reduce((sum, row) => sum + Number(row.qty ?? 0), 0);
  const left = soldQty - alreadyReturned;
  if (left <= 0) {
    return { tone: "error", text: `CPF4101 - All ${soldQty} of ${productCode} from invoice ${invoiceNumber} are already returned.` };
  }
  if (qty > left) {
    return { tone: "error", text: `CPF4101 - Only ${left} of ${productCode} can still be returned from invoice ${invoiceNumber}.` };
  }

  const method = (fields.refund_method ?? "ORIGINAL TENDER").toUpperCase().replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  const originalTender = String(sale.tender ?? "CARD").toUpperCase();
  const refundTender = method === "STORE CREDIT" ? "STORE CREDIT" : originalTender;
  const reason = RETURN_REASONS.includes((fields.reason ?? "").toUpperCase() as (typeof RETURN_REASONS)[number])
    ? (fields.reason ?? "").toUpperCase()
    : "OTHER";
  // A defective part must not go back on the shelf as sellable stock.
  const restocked = reason !== "DEFECTIVE";

  const unitPrice = Number(line.unit_price ?? 0);
  const lineTotal = Number((unitPrice * qty).toFixed(2));
  const invoiceSubtotal = Number(sale.subtotal ?? 0);
  const invoiceTax = Number(sale.tax ?? 0);
  const taxRatio = invoiceSubtotal > 0 ? invoiceTax / invoiceSubtotal : 0;
  const taxRefund = Number((lineTotal * taxRatio).toFixed(2));
  const refundTotal = Number((lineTotal + taxRefund).toFixed(2));

  // Card money can only go back through the charge that captured it. When the
  // invoice names a Stripe payment, the refund is sent now; when it does not,
  // the return is still recorded and the card refund is done by hand in the
  // Stripe dashboard.
  // Stamped before the refund so a retried post sends the same idempotency key
  // and never refunds the card twice.
  const returnNumber = stamp("RT");
  const cardRefund = refundTender === "CARD" && method !== "STORE CREDIT";
  const paymentIntentId = String(sale.stripe_payment_intent_id ?? "");
  let stripeRefundId: string | null = null;
  let stripeNote = "";
  if (cardRefund) {
    const gateway = stripeMode();
    if (!stripe || gateway === "none") {
      stripeNote = " Stripe is not configured, so the card refund was not sent.";
    } else if (stripeGatewayBlocked()) {
      // The live shop must refund through the live gateway. A test refund would
      // report success while the customer's real card stays charged.
      return {
        tone: "error",
        text: "CPF4132 - This server has no live Stripe key, so no card refund was sent. Post the return as STORE CREDIT, or ask an administrator to set the live Stripe keys.",
      };
    } else if (!paymentIntentId.startsWith("pi_")) {
      stripeNote = " This invoice has no linked card charge, so refund the card in Stripe.";
    } else {
      // Read the charge itself: it reports what was captured and everything
      // Stripe has already given back, including refunds still settling and
      // refunds older than the first page of a list.
      let captured = Number(sale.total ?? 0);
      let alreadyRefunded = 0;
      try {
        const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
          expand: ["latest_charge"],
        });
        const charge = intent.latest_charge;
        if (charge && typeof charge !== "string") {
          captured = Number((charge.amount / 100).toFixed(2));
          alreadyRefunded = Number((charge.amount_refunded / 100).toFixed(2));
        } else {
          captured = Number((intent.amount_received / 100).toFixed(2));
        }
      } catch (readError) {
        console.error("Could not read the card charge for a return:", readError);
        return {
          tone: "error",
          text: `CPF9898 - The card charge for invoice ${invoiceNumber} could not be read from Stripe, so no refund was sent.`,
        };
      }
      const available = Number((captured - alreadyRefunded).toFixed(2));
      if (refundTotal > available + 0.001) {
        return {
          tone: "error",
          text: `CPF4101 - Only $${available.toFixed(2)} is still refundable to the card on invoice ${invoiceNumber}. Use STORE CREDIT for the rest.`,
        };
      }
      try {
        const refund = await stripe.refunds.create(
          {
            payment_intent: paymentIntentId,
            amount: Math.round(refundTotal * 100),
            metadata: { invoice_number: invoiceNumber, screen: "1.3", reason, return_number: returnNumber },
          },
          // Built from what this return does, not from a clock: a post retried
          // after a timeout sends the same key and cannot refund twice.
          { idempotencyKey: `erp-return-refund-${invoiceNumber}-${productCode}-${qty}-${alreadyReturned}` }
        );
        stripeRefundId = refund.id;
        if (refund.status !== "succeeded") {
          stripeNote = ` Card refund ${refund.id} was accepted by Stripe and is ${refund.status}; the money has not left yet.`;
        } else {
          stripeNote =
            gateway === "live"
              ? ` Card refund ${refund.id} sent to the live Stripe gateway.`
              : ` Card refund ${refund.id} sent to the Stripe TEST gateway; no real money moved.`;
        }
      } catch (error) {
        // Stripe's wording is for developers, so it is logged and the screen
        // shows one sentence staff can act on.
        console.error("Stripe refused a card refund:", error);
        return {
          tone: "error",
          text: `CPF9898 - Stripe refused the card refund for invoice ${invoiceNumber}. Check the charge in the Stripe dashboard, then try STORE CREDIT.`,
        };
      }
    }
  }

  let creditCode: string | null = null;
  if (refundTender === "STORE CREDIT") {
    creditCode = `CREDIT-${returnNumber.slice(-6)}`;
    const endsAt = new Date(Date.now() + 365 * 86400000).toISOString();
    const { error: creditError } = await supabaseAdmin.from("promo_codes").insert({
      code: creditCode,
      kind: "fixed",
      value: refundTotal,
      min_subtotal: 0,
      ends_at: endsAt,
      max_redemptions: 1,
      per_customer_limit: 1,
      active: true,
      source: "store_credit",
      note: `Return ${returnNumber} on invoice ${invoiceNumber}`.slice(0, 200),
    });
    if (creditError) {
      return { tone: "error", text: `CPF9898 - Store credit could not be issued: ${creditError.message}` };
    }
  }

  const { error: insertError } = await supabaseAdmin.from("erp_returns").insert({
    return_number: returnNumber,
    store_code: session.store,
    status: "POSTED",
    invoice_number: invoiceNumber,
    customer_name: sale.customer_name ?? null,
    product_code: productCode,
    description: line.description ?? productCode,
    qty,
    unit_price: unitPrice,
    line_total: lineTotal,
    tax_refund: taxRefund,
    refund_total: refundTotal,
    refund_method: method === "STORE CREDIT" ? "STORE CREDIT" : "ORIGINAL TENDER",
    refund_tender: refundTender,
    reason,
    restocked,
    credit_code: creditCode,
    stripe_refund_id: stripeRefundId,
    stripe_payment_intent_id: paymentIntentId.startsWith("pi_") ? paymentIntentId : null,
    user_id: session.sub,
    employee_number: session.emp,
    approved_by: session.emp,
    note: fields.note ?? null,
  });
  if (insertError) {
    return {
      tone: "error",
      text: insertError.code === "42P01" ? RETURN_TABLE_MISSING : `CPF9898 - ${insertError.message}`,
    };
  }

  if (restocked) await adjustStock(productCode, session.store, { on_hand: qty });

  await logErpAudit({
    session,
    action: "RETURN_POST",
    screen: "1.3",
    detail: `${returnNumber} ${invoiceNumber} ${productCode} x${qty} $${refundTotal} ${refundTender}${creditCode ? ` ${creditCode}` : ""}`,
  });

  return {
    tone: "success",
    text: `Return ${returnNumber} posted on invoice ${invoiceNumber}: ${qty} x ${productCode}, $${refundTotal.toFixed(2)} back by ${refundTender}${creditCode ? ` (code ${creditCode})` : ""}. ${restocked ? "Part is back on hand." : "Defective part left out of sellable stock."}${stripeNote}`,
  };
}

const ACTIONS: Record<string, { screen: string; run: (ctx: ActionContext) => Promise<ErpActionResult> }> = {
  "sale.create": { screen: "1.1", run: saleCreate },
  "return.process": { screen: "1.3", run: returnProcess },
  "hold.ticket": { screen: "1.2", run: holdTicket },
  "special-order.create": { screen: "1.4", run: specialOrderCreate },
  "po.create": { screen: "12.1", run: poCreate },
  "receive.po": { screen: "3.4", run: receivePo },
  "credential.save": { screen: "8.1", run: credentialSave },
  "price.update": { screen: "8.2", run: priceUpdate },
  "workorder.update": { screen: "9.4", run: workorderUpdate },
  "punch.toggle": { screen: "7.1", run: punchToggle },
  "rollup.recalc": { screen: "15.3", run: rollupRecalc },
};

export async function runErpAction(
  action: string,
  session: ErpSessionLike,
  fields: Record<string, string>
): Promise<ErpActionResult> {
  const entry = ACTIONS[action];
  if (!entry) return { tone: "error", text: `CPF0006 - Action ${action} is not defined.` };
  if (!canOpenErpSection(session.role, entry.screen)) {
    await logErpAudit({ session, action: "BLOCKED_ACTION", screen: entry.screen, detail: action });
    return { tone: "error", text: "CPF9802 - Not authorized to this action. Insufficient security level." };
  }
  try {
    return await entry.run({ session, fields });
  } catch (error) {
    return { tone: "error", text: `CPF9898 - ${(error as Error).message}` };
  }
}
