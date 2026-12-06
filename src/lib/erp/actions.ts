import { supabaseAdmin } from "@/lib/supabase-admin";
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

async function adjustStock(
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

const ACTIONS: Record<string, { screen: string; run: (ctx: ActionContext) => Promise<ErpActionResult> }> = {
  "sale.create": { screen: "1.1", run: saleCreate },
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
