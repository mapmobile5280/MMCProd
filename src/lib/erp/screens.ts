import { supabaseAdmin } from "@/lib/supabase-admin";
import { canOpenErpSection, canSeeCost, defaultErpRole, type ErpRole } from "./rbac";
import { STAFF_ROLES } from "@/lib/roles";
import { erpNode, sortedChildren, type ErpMenuNode, type ErpNode } from "./menu";
import {
  expireHeldTickets,
  HOLD_MAX_AGE_DAYS,
  HOLD_TABLE_MISSING,
  RETURN_METHODS,
  RETURN_REASONS,
  RETURN_TABLE_MISSING,
} from "./actions";

/**
 * Server-side display-file builder.
 *
 * A menu is its filtered option list; a data screen is a subfile of live
 * Supabase rows plus, where the screen writes, an entry form. Every screen has
 * a definition so the 20-module tree is walkable; screens without a table fall
 * back to a display file that still shows the IBM i prompts and a message.
 */

export type ErpMode = "VIEW" | "NEW" | "OLD" | "MOD" | "DEL" | "PRT";

export interface ErpColumn {
  key: string;
  label: string;
  width: number;
  align?: "left" | "right";
}

export interface ErpOption {
  id: string;
  title: string;
  go?: string;
}

export interface ErpField {
  name: string;
  label: string;
  value: string;
  editable?: boolean;
  numeric?: boolean;
  maxLength?: number;
  hint?: string;
  options?: string[];
}

export interface ErpView {
  id: string;
  title: string;
  mode: ErpMode;
  instructions: string;
  options?: ErpOption[];
  columns?: ErpColumn[];
  rows?: Record<string, string | number | null>[];
  fields?: ErpField[];
  lines?: string[];
  action?: string;
  submitLabel?: string;
  message?: { text: string; tone: "info" | "error" | "success" };
  more?: boolean;
}

export interface ErpSessionLike {
  sub: string;
  emp: string;
  role: ErpRole;
  store: string;
}

interface ScreenDef {
  table?: string;
  columns?: ErpColumn[];
  order?: { column: string; ascending?: boolean };
  limit?: number;
  search?: string[];
  form?: ErpField[];
  action?: string;
  submitLabel?: string;
  custom?:
    | "inventory"
    | "customers"
    | "credentials"
    | "daily-sales"
    | "mock-numbers"
    | "restock"
    | "punch"
    | "timecard"
    | "clocked-in"
    | "bay-board"
    | "work-orders"
    | "held-tickets"
    | "returns"
    | "open-pos";
  lines?: string[];
}

const col = (key: string, label: string, width: number, align: "left" | "right" = "left"): ErpColumn => ({
  key,
  label,
  width,
  align,
});

const money = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : "";
};

const stockAt = (row: Record<string, unknown>, store: string) => {
  const byStore = (row.stock_by_store ?? {}) as Record<string, { on_hand?: number }>;
  return Number(byStore?.[store]?.on_hand ?? 0);
};

export const SCREEN_DEFS: Record<string, ScreenDef> = {
  "1.1": {
    table: "erp_sales_view",
    columns: [
      col("invoice_number", "Invoice", 16),
      col("customer_name", "Customer", 24),
      col("total", "Total", 10, "right"),
      col("tender", "Tender", 10),
      col("status", "Status", 10),
    ],
    order: { column: "created_at", ascending: false },
    limit: 20,
    form: [
      { name: "product_code", label: "Product Code", value: "", editable: true, maxLength: 16 },
      { name: "qty", label: "Quantity", value: "1", editable: true, numeric: true, maxLength: 4 },
      { name: "unit_price", label: "Unit Price", value: "", editable: true, numeric: true, maxLength: 10, hint: "Blank = retail" },
      { name: "customer_name", label: "Customer", value: "WALK-IN", editable: true, maxLength: 40 },
      { name: "customer_phone", label: "Phone", value: "", editable: true, maxLength: 20 },
      { name: "vehicle_ymm", label: "Vehicle Y/M/M", value: "", editable: true, maxLength: 40 },
      { name: "tender", label: "Tender", value: "CARD", editable: true, options: ["CARD", "CASH", "FINANCING", "GIFT CARD"] },
      {
        name: "post_mode",
        label: "Entry Mode",
        value: "POST INVOICE",
        editable: true,
        options: ["POST INVOICE", "HOLD TICKET"],
        hint: "A held ticket is recalled from 1.2",
      },
    ],
    action: "sale.create",
    submitLabel: "Post invoice",
  },
  "1.2": {
    custom: "held-tickets",
    form: [
      { name: "hold_number", label: "Ticket / Hold #", value: "", editable: true, maxLength: 20, hint: "Click a held ticket above" },
      { name: "action", label: "Action", value: "RECALL", editable: true, options: ["RECALL", "ADD LINE", "CONVERT", "RELEASE", "VOID", "PULL BOOKING"] },
      { name: "product_code", label: "Product Code", value: "", editable: true, maxLength: 16, hint: "ADD LINE only" },
      { name: "qty", label: "Quantity", value: "1", editable: true, numeric: true, maxLength: 4 },
      { name: "unit_price", label: "Unit Price", value: "", editable: true, numeric: true, maxLength: 10, hint: "Blank = retail" },
      { name: "tender", label: "Tender", value: "CARD", editable: true, options: ["CARD", "CASH", "FINANCING", "GIFT CARD"] },
      { name: "note", label: "Ticket Note", value: "", editable: true, maxLength: 80 },
      { name: "booking_ref", label: "Online Booking (ID)", value: "", editable: true, maxLength: 40, hint: "Click a booking row to pull it in" },
    ],
    action: "hold.ticket",
    submitLabel: "Process ticket",
  },
  "1.3": {
    custom: "returns",
    form: [
      { name: "invoice_number", label: "Original Invoice", value: "", editable: true, maxLength: 20, hint: "Click an invoice row above" },
      { name: "product_code", label: "Product Code", value: "", editable: true, maxLength: 16, hint: "Blank = first line" },
      { name: "qty", label: "Quantity", value: "1", editable: true, numeric: true, maxLength: 4 },
      { name: "refund_method", label: "Refund Method", value: "ORIGINAL TENDER", editable: true, options: [...RETURN_METHODS], hint: "Manager chooses" },
      { name: "reason", label: "Return Reason", value: "CUSTOMER CHANGED MIND", editable: true, options: [...RETURN_REASONS] },
      { name: "note", label: "Note", value: "", editable: true, maxLength: 80 },
    ],
    action: "return.process",
    submitLabel: "Post return",
  },
  "1.4": {
    table: "erp_special_orders",
    columns: [
      col("spec_number", "Spec#", 14),
      col("customer_name", "Customer", 22),
      col("product_code", "Product", 12),
      col("status", "Status", 12),
      col("balance_due", "Balance", 10, "right"),
    ],
    order: { column: "created_at", ascending: false },
    limit: 20,
    form: [
      { name: "customer_name", label: "Customer", value: "", editable: true, maxLength: 40 },
      { name: "customer_phone", label: "Phone", value: "", editable: true, maxLength: 20 },
      { name: "product_code", label: "Product Code", value: "", editable: true, maxLength: 16 },
      { name: "qty", label: "Quantity", value: "1", editable: true, numeric: true, maxLength: 4 },
      { name: "vendor_code", label: "Vendor", value: "KEN", editable: true, maxLength: 6, hint: "Blank = item vendor" },
      { name: "deposit_paid", label: "Deposit Paid", value: "0", editable: true, numeric: true, maxLength: 10 },
      { name: "origin", label: "Origin", value: "STORE", editable: true, options: ["STORE", "PHONE", "EMAIL", "WEB"] },
    ],
    action: "special-order.create",
    submitLabel: "Open special order",
  },
  "2.1": {
    custom: "daily-sales",
    columns: [col("metric", "Metric", 34), col("value", "Value", 20, "right")],
  },
  "2.2": {
    table: "erp_sales_view",
    columns: [
      col("invoice_number", "Invoice", 16),
      col("customer_name", "Customer", 24),
      col("total", "Total", 10, "right"),
      col("status", "Status", 12),
    ],
    order: { column: "created_at", ascending: false },
    limit: 25,
  },
  "2.3": {
    custom: "daily-sales",
    columns: [col("metric", "Metric", 34), col("value", "Value", 20, "right")],
  },
  "2.4": {
    table: "erp_audit_logs",
    columns: [
      col("created_at", "When", 20),
      col("employee_number", "Emp#", 8),
      col("action", "Action", 18),
      col("screen", "Screen", 12),
      col("detail", "Detail", 24),
    ],
    order: { column: "created_at", ascending: false },
    limit: 30,
  },
  "2.5": {
    table: "erp_sales_view",
    columns: [col("tender", "Tender", 16), col("store_code", "Store", 8), col("total", "Total", 12, "right")],
    order: { column: "created_at", ascending: false },
    limit: 30,
  },
  "2.6": {
    table: "erp_sales_view",
    columns: [col("vehicle_ymm", "Vehicle", 24), col("invoice_number", "Invoice", 16), col("total", "Total", 12, "right")],
    order: { column: "created_at", ascending: false },
    limit: 30,
  },
  "2.7": {
    table: "erp_sale_items",
    columns: [
      col("product_code", "Product", 12),
      col("section_code", "Section", 10),
      col("qty", "Qty", 6, "right"),
      col("line_total", "Line Total", 12, "right"),
    ],
    order: { column: "created_at", ascending: false },
    limit: 30,
  },
  "2.8": {
    table: "erp_sales_view",
    columns: [
      col("store_code", "Store", 8),
      col("invoice_number", "Invoice", 16),
      col("total", "Total", 12, "right"),
      col("gross_profit", "GP", 12, "right"),
    ],
    order: { column: "created_at", ascending: false },
    limit: 40,
  },
  "2.26.1": {
    table: "profiles",
    columns: [
      col("full_name", "Rep", 24),
      col("map_id", "MAP ID", 10),
      col("role", "Role", 14),
      col("email", "Email", 28),
    ],
    limit: 40,
  },
  "2.26.2": {
    table: "erp_sales_view",
    columns: [
      col("employee_number", "Emp#", 8),
      col("invoice_number", "Invoice", 16),
      col("total", "Total", 12, "right"),
      col("gross_profit", "GP", 12, "right"),
    ],
    order: { column: "created_at", ascending: false },
    limit: 30,
  },
  "2.26.3": {
    table: "erp_sale_items",
    columns: [
      col("product_code", "Product", 12),
      col("description", "Description", 32),
      col("qty", "Qty", 6, "right"),
      col("line_total", "Total", 12, "right"),
    ],
    order: { column: "created_at", ascending: false },
    limit: 25,
  },
  "2.26.4": {
    table: "erp_install_view",
    columns: [
      col("technician", "Installer", 18),
      col("vehicle_ymm", "Vehicle", 22),
      col("status", "Status", 12),
      col("billed_hours", "Hours", 8, "right"),
    ],
    order: { column: "created_at", ascending: false },
    limit: 25,
  },
  "2.26.5": {
    table: "erp_sales_view",
    columns: [col("employee_number", "Emp#", 8), col("status", "Status", 14), col("total", "Total", 12, "right")],
    order: { column: "created_at", ascending: false },
    limit: 30,
  },
  "2.26.32": { custom: "mock-numbers" },
  "3.1": {
    custom: "inventory",
    search: ["product_code", "description", "model_number", "vendor_code"],
  },
  "3.2": {
    table: "erp_catalog_view",
    columns: [col("product_code", "Product", 12), col("description", "Description", 34), col("on_hand", "On Hand", 8, "right")],
    limit: 25,
  },
  "3.3": {
    table: "erp_catalog_view",
    columns: [
      col("product_code", "Product", 12),
      col("description", "Harness / Dash Kit", 38),
      col("vendor_code", "Vendor", 8),
      col("retail_price", "Retail", 10, "right"),
    ],
    search: ["description", "product_code"],
    limit: 25,
  },
  "3.4": {
    custom: "open-pos",
    form: [
      { name: "po_number", label: "PO Number", value: "", editable: true, maxLength: 20 },
      { name: "qty", label: "Qty Received", value: "", editable: true, numeric: true, maxLength: 6 },
      { name: "bin", label: "Bin / Location", value: "A-01", editable: true, maxLength: 12 },
    ],
    action: "receive.po",
    submitLabel: "Post receiving batch (RB)",
  },
  "3.5": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("vendor_code", "Vendor", 8), col("status", "Status", 12), col("total", "Total", 12, "right")], limit: 25 },
  "3.6": { table: "erp_catalog_view", columns: [col("product_code", "Product", 12), col("description", "Description", 38), col("restock_sold_qty", "Sold", 8, "right")], limit: 25 },
  "3.7": { table: "erp_catalog_view", columns: [col("product_code", "Product", 12), col("description", "Description", 34), col("cost", "Cost", 10, "right")], limit: 25 },
  "3.8": { table: "erp_product_codes", columns: [col("code", "Code", 10), col("description", "Assembly", 34), col("auto_discount_pct", "Disc %", 8, "right")], limit: 25 },
  "3.9": { table: "erp_sale_items", columns: [col("serial_number", "Serial", 18), col("product_code", "Product", 12), col("description", "Description", 30)], limit: 25 },
  "3.10.1": { table: "erp_vendors", columns: [col("code", "Code", 8), col("name", "Vendor", 28), col("costing_method", "Costing", 10), col("terms", "Terms", 12)], limit: 30 },
  "3.10.2": { table: "erp_product_codes", columns: [col("code", "Code", 8), col("description", "Description", 28), col("taxable", "Tax", 6), col("auto_discount_pct", "Disc %", 8, "right"), col("auto_markup_pct", "Markup %", 9, "right")], limit: 30 },
  "3.10.3": { table: "erp_sections", columns: [col("code", "Section", 10), col("description", "Description", 30), col("store_code", "Store", 8), col("bin_location", "Bin", 12)], limit: 30 },
  "3.11": { table: "erp_catalog_view", columns: [col("product_code", "Product", 12), col("description", "Description", 34), col("condition", "Condition", 12), col("retail_price", "Retail", 10, "right")], limit: 25 },
  "3.12": { table: "erp_receiving_batches", columns: [col("batch_number", "Batch", 14), col("po_number", "PO", 14), col("qty_received", "Qty", 6, "right"), col("created_at", "When", 20)], order: { column: "created_at", ascending: false }, limit: 25 },
  "4.1": { custom: "customers", search: ["name", "phone", "email"] },
  "4.2": {
    table: "erp_sales_view",
    columns: [col("invoice_number", "Invoice", 16), col("customer_name", "Customer", 24), col("total", "Total", 12, "right"), col("status", "Status", 12)],
    order: { column: "created_at", ascending: false },
    limit: 25,
  },
  "4.3": { table: "erp_install_view", columns: [col("vehicle_ymm", "Vehicle", 24), col("work_order_number", "WO", 12), col("status", "Status", 12), col("technician", "Tech", 16)], limit: 25 },
  "4.4": { table: "erp_sale_items", columns: [col("serial_number", "Serial", 18), col("product_code", "Product", 12), col("warranty_months", "Warranty", 10, "right")], limit: 25 },
  "4.5": { table: "erp_install_view", columns: [col("vehicle_ymm", "Vehicle", 22), col("tech_notes", "Notes", 40)], limit: 25 },
  "4.6": { table: "erp_vendors", columns: [col("code", "Code", 8), col("name", "Vendor", 26), col("rep_name", "Rep", 18), col("phone", "Phone", 16)], limit: 30 },
  "4.7": { table: "erp_vendors", columns: [col("code", "Code", 8), col("name", "Distributor", 28), col("stock_feed", "Feed", 14), col("last_polled_at", "Polled", 18)], limit: 25 },
  "4.8": { table: "erp_customer_view", columns: [col("name", "Name", 24), col("phone", "Phone", 16), col("email", "Email", 26)], limit: 25 },
  "5.1": { custom: "daily-sales", columns: [col("metric", "Metric", 34), col("value", "Value", 20, "right")] },
  "5.2": { table: "erp_sales_view", columns: [col("tender", "Batch Tender", 18), col("store_code", "Store", 8), col("total", "Settled", 12, "right")], limit: 25 },
  "5.3": { table: "erp_catalog_view", columns: [col("vendor_code", "Vendor", 8), col("product_code", "Product", 12), col("cost", "Cost", 10, "right"), col("retail_price", "Retail", 10, "right"), col("cyr_sales", "CYR", 10, "right")], limit: 30 },
  "5.4": { table: "erp_catalog_view", columns: [col("product_code", "Product", 12), col("description", "Description", 30), col("cost", "Cost", 10, "right"), col("map_price", "MAP", 10, "right"), col("retail_price", "Retail", 10, "right")], limit: 25 },
  "5.5": { custom: "restock" },
  "5.6": { table: "erp_catalog_view", columns: [col("product_code", "Product", 12), col("description", "Description", 34), col("restock_sold_qty", "Sold", 8, "right"), col("last_sold_at", "Last Sold", 18)], limit: 30 },
  "5.7": { table: "erp_receiving_batches", columns: [col("batch_number", "Batch", 14), col("qty_received", "Counted", 8, "right"), col("variance", "Variance", 10, "right")], limit: 25 },
  "5.8": { custom: "daily-sales", columns: [col("metric", "Metric", 34), col("value", "Value", 20, "right")] },
  "5.9": { table: "erp_sales_view", columns: [col("store_code", "Store", 8), col("tax", "Tax", 12, "right"), col("total", "Sales", 12, "right")], limit: 25 },
  "5.10": { table: "erp_sales_view", columns: [col("employee_number", "Emp#", 8), col("gross_profit", "GP", 12, "right")], limit: 30 },
  "6.1": { table: "erp_catalog_view", columns: [col("product_code", "SKU", 12), col("description", "Description", 36), col("retail_price", "Price", 10, "right")], limit: 25 },
  "6.2": { table: "erp_catalog_view", columns: [col("product_code", "SKU", 12), col("bin_location", "Bin", 12), col("description", "Description", 34)], limit: 25 },
  "6.3": { table: "erp_special_orders", columns: [col("spec_number", "Spec#", 14), col("customer_name", "Customer", 24), col("status", "Status", 12)], limit: 25 },
  "6.4": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("vehicle_ymm", "Vehicle", 24), col("bay", "Bay", 8)], limit: 25 },
  "6.5": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("parts_status", "Parts", 14), col("bay", "Bay", 8)], limit: 25 },
  "6.6": { table: "erp_catalog_view", columns: [col("product_code", "SKU", 12), col("description", "Description", 34), col("condition", "Condition", 14)], limit: 25 },
  "7.1": {
    custom: "punch",
    form: [
      { name: "intent", label: "Punch Action", value: "AUTO", editable: true, options: ["AUTO", "IN", "OUT"] },
    ],
    action: "punch.toggle",
    submitLabel: "Record punch",
  },
  "7.2": { custom: "timecard" },
  "7.3": { custom: "timecard" },
  "7.4": { custom: "clocked-in" },
  "7.5": { table: "erp_time_logs", columns: [col("employee_number", "Emp#", 8), col("clock_in", "In", 20), col("clock_out", "Out", 20), col("break_minutes", "Break", 8, "right")], order: { column: "clock_in", ascending: false }, limit: 25 },
  "8.1": {
    custom: "credentials",
    form: [
      { name: "email", label: "Staff Email", value: "", editable: true, maxLength: 60, hint: "Existing website staff profile" },
      { name: "employee_number", label: "Employee #", value: "", editable: true, numeric: true, maxLength: 8 },
      { name: "pin", label: "PIN", value: "", editable: true, numeric: true, maxLength: 8, hint: "Leave blank to keep" },
      { name: "store_code", label: "Store", value: "DEN", editable: true, maxLength: 4, options: ["DEN", "LKW", "AUR", "WST"] },
      { name: "commission_tier", label: "Commission %", value: "0", editable: true, numeric: true, maxLength: 6 },
      { name: "erp_role", label: "ERP Role", value: "SALESPERSON", editable: true, maxLength: 18, options: ["SALESPERSON", "INSTALLER", "INVENTORY_CLERK", "BOOKKEEPER", "MANAGER", "ADMIN"] },
    ],
    action: "credential.save",
    submitLabel: "Write credential record",
  },
  "8.2": {
    custom: "inventory",
    form: [
      { name: "product_code", label: "Product Code", value: "", editable: true, maxLength: 16 },
      { name: "retail_price", label: "Retail Price", value: "", editable: true, numeric: true, maxLength: 10 },
      { name: "map_price", label: "MAP Price", value: "", editable: true, numeric: true, maxLength: 10 },
    ],
    action: "price.update",
    submitLabel: "Update item pricing",
  },
  "8.3": { table: "erp_sections", columns: [col("store_code", "Store", 8), col("code", "Section", 10), col("description", "Description", 30), col("tax_rate", "Tax %", 8, "right")], limit: 30 },
  "8.4": { lines: ["Receipt printer     : EPSON TM-T88VI / USB", "Label printer       : ZEBRA ZD421 / USB", "Hang-tag printer    : ZEBRA ZD421 / NETWORK", "Bay printer         : HP LASERJET / NETWORK", "", "Press F5 to re-poll the devices."] },
  "8.5": { lines: ["ROLE MATRIX IS ENFORCED IN src/lib/erp/rbac.ts", "", "ADMIN              : all screens 1.1 through 20.5", "MANAGER            : store operations, pricing, labour", "SALESPERSON        : POS, own metrics, stock inquiry", "INSTALLER          : bay, fitment, own timecard", "INVENTORY_CLERK    : stock control, purchasing, labels", "BOOKKEEPER         : AR, AP, GL, payroll reporting", "", "Blocked attempts are written to erp_audit_logs (15.2)."] },
  "8.6": { table: "erp_user_credentials", columns: [col("employee_number", "Emp#", 8), col("full_name", "User", 24), col("store_code", "Store", 8), col("erp_role", "ERP Role", 16), col("updated_at", "Signed On", 20)], limit: 30 },
  "8.7": { lines: ["Code 01  Pricing error", "Code 02  Customer goodwill", "Code 03  Damaged / defective", "Code 04  Competitor price match", "Code 05  Employee purchase", "", "Void threshold     : $250.00 (manager approval)", "Discount threshold : 15.00 % (manager approval)"] },
  "8.8": { lines: ["CASH      / no fee", "VISA/MC   / 2.60 % + $0.10", "AMEX      / 3.50 %", "DISCOVER  / 2.40 %", "SNAP FINANCE / 9.99 % APR promo", "ACIMA     / lease-to-own", "GIFT CARD / no fee"] },
  "8.9": { lines: ["STORE 01 DENVER    M-F 09:00-19:00  SAT 09:00-18:00  SUN 10:00-17:00", "STORE 02 LAKEWOOD  M-F 09:00-19:00  SAT 09:00-18:00  SUN CLOSED", "STORE 03 AURORA    M-F 09:00-19:00  SAT 09:00-18:00  SUN 10:00-17:00", "STORE 04 WESTMINSTER M-F 09:00-19:00 SAT 09:00-18:00 SUN CLOSED"] },
  "8.10": { lines: ["Default store          : DEN", "Default printer        : RECEIPT", "Screen density         : 24 x 80", "Session timeout        : 8 hours", "Record mode on entry   : VIEW", "Command history depth  : 50"] },
  "9.1": { custom: "bay-board" },
  "9.2": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("vehicle_ymm", "Vehicle", 24), col("check_in_notes", "Check-In Notes", 36)], limit: 20 },
  "9.3": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("labor_hours", "Hours", 8, "right"), col("labor_rate", "Rate", 8, "right"), col("estimated_total", "Estimate", 10, "right")], limit: 20 },
  "9.4": {
    custom: "work-orders",
    form: [
      { name: "work_order_number", label: "Work Order", value: "", editable: true, maxLength: 14 },
      { name: "status", label: "Status", value: "IN_PROGRESS", editable: true, maxLength: 14, options: ["SCHEDULED", "IN_PROGRESS", "QC", "COMPLETE", "ON_HOLD"] },
      { name: "bay", label: "Bay", value: "1", editable: true, maxLength: 4, options: ["1", "2", "3", "4", "5", "6"] },
    ],
    action: "workorder.update",
    submitLabel: "Update work order",
  },
  "9.5": { table: "erp_install_view", columns: [col("technician", "Technician", 18), col("bay", "Bay", 6), col("certification", "MECP", 12)], limit: 20 },
  "9.6": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("fabrication_notes", "Fabrication", 46)], limit: 20 },
  "9.7": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("qc_status", "QC", 12), col("customer_signature", "Sign-Off", 20)], limit: 20 },
  "9.8": { table: "erp_install_view", columns: [col("bay", "Bay", 6), col("billed_hours", "Billed", 8, "right"), col("turnaround_hours", "Turnaround", 10, "right")], limit: 20 },
  "9.9": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("rework_reason", "Rework", 30), col("status", "Status", 12)], limit: 20 },
  "9.10": { table: "erp_product_codes", columns: [col("code", "Code", 8), col("description", "Consumable", 32)], limit: 20 },
  "10.1": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Fleet / Dealer", 26), col("terms", "Terms", 10), col("credit_limit", "Limit", 12, "right")], limit: 25 },
  "10.2": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Account", 26), col("balance", "Balance", 12, "right"), col("current_bucket", "Current", 12, "right")], limit: 25 },
  "10.3": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("account_code", "Account", 10), col("debit", "Debit", 10, "right"), col("credit", "Credit", 10, "right")], limit: 25 },
  "10.4": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Account", 26), col("credit_limit", "Limit", 12, "right"), col("credit_hold", "Hold", 8)], limit: 25 },
  "10.5": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Account", 26), col("balance", "Balance", 12, "right")], limit: 25 },
  "10.6": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("account_code", "Account", 10), col("memo", "Memo", 34)], limit: 25 },
  "10.7": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("account_code", "Account", 10), col("credit", "Credit", 12, "right")], limit: 25 },
  "10.8": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("memo", "Write-Off", 40), col("debit", "Amount", 12, "right")], limit: 25 },
  "11.1": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("vendor_code", "Vendor", 8), col("status", "Status", 12), col("total", "Total", 12, "right")], limit: 25 },
  "11.2": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("vendor_code", "Vendor", 8), col("total", "Total", 12, "right"), col("due_date", "Due", 12)], limit: 25 },
  "11.3": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("memo", "Payment", 36), col("credit", "Amount", 12, "right")], limit: 25 },
  "11.4": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("vendor_code", "Vendor", 8), col("status", "Status", 12), col("total", "Credit", 12, "right")], limit: 25 },
  "11.5": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("memo", "Recurring", 38), col("debit", "Amount", 12, "right")], limit: 25 },
  "11.6": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("account_code", "Account", 10), col("created_at", "Posted", 20)], order: { column: "created_at", ascending: false }, limit: 25 },
  "11.7": { table: "erp_vendors", columns: [col("code", "Vendor", 8), col("name", "Name", 28), col("tax_id", "Tax ID", 16)], limit: 25 },
  "12.1": {
    custom: "open-pos",
    form: [
      { name: "vendor_code", label: "Vendor", value: "KEN", editable: true, maxLength: 6, options: ["KEN", "APL", "PIO", "KCK"] },
      { name: "po_type", label: "PO Type", value: "PO", editable: true, maxLength: 4, options: ["PO", "WO", "NO", "UO"] },
      { name: "costing", label: "Costing", value: "CE", editable: true, maxLength: 4, options: ["CE", "DE"] },
      { name: "product_code", label: "Product Code", value: "", editable: true, maxLength: 16 },
      { name: "qty", label: "Quantity", value: "", editable: true, numeric: true, maxLength: 6 },
      { name: "unit_cost", label: "Unit Cost", value: "", editable: true, numeric: true, maxLength: 10 },
    ],
    action: "po.create",
    submitLabel: "Create purchase order",
  },
  "12.2": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("vendor_code", "Vendor", 8), col("transmit_status", "Transmit", 12), col("status", "Status", 12)], limit: 25 },
  "12.3": { table: "erp_special_orders", columns: [col("spec_number", "Spec#", 14), col("customer_name", "Customer", 24), col("status", "Status", 14), col("linked_po_number", "PO", 14)], limit: 25 },
  "12.4": { custom: "restock" },
  "12.5": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("vendor_code", "Vendor", 8), col("eta", "ETA", 12), col("status", "Status", 12)], order: { column: "created_at", ascending: false }, limit: 30 },
  "12.6": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("store_code", "Store", 8), col("drop_ship", "Drop Ship", 12)], limit: 25 },
  "12.7": { table: "erp_vendors", columns: [col("code", "Vendor", 8), col("name", "Name", 28), col("price_file", "Price File", 22)], limit: 25 },
  "12.8": { table: "erp_vendors", columns: [col("code", "Vendor", 8), col("lead_time_days", "Lead", 8, "right"), col("fill_rate", "Fill %", 8, "right")], limit: 25 },
  "13.1": { table: "erp_product_codes", columns: [col("code", "Promo", 10), col("description", "Description", 34), col("auto_discount_pct", "Disc %", 8, "right")], limit: 25 },
  "13.2": { table: "erp_product_codes", columns: [col("code", "Bundle", 10), col("description", "Description", 34), col("auto_markup_pct", "Markup %", 9, "right")], limit: 25 },
  "13.3": { table: "erp_sale_items", columns: [col("product_code", "Spiff Item", 12), col("description", "Description", 34), col("line_total", "Sales", 12, "right")], limit: 25 },
  "13.4": { table: "erp_user_credentials", columns: [col("full_name", "Rep", 22), col("erp_role", "Role", 16), col("commission_tier", "Tier %", 8, "right")], limit: 25 },
  "13.5": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Account", 26), col("discount_tier", "Tier", 10)], limit: 25 },
  "13.6": { table: "erp_catalog_view", columns: [col("product_code", "SKU", 12), col("description", "Description", 32), col("map_price", "MAP", 10, "right")], limit: 25 },
  "13.7": { table: "erp_catalog_view", columns: [col("product_code", "SKU", 12), col("description", "Description", 32), col("condition", "Condition", 12)], limit: 25 },
  "14.1": { table: "erp_time_logs", columns: [col("employee_number", "Emp#", 8), col("clock_in", "Shift Start", 20), col("clock_out", "Shift End", 20)], limit: 25 },
  "14.2": { custom: "daily-sales", columns: [col("metric", "Metric", 34), col("value", "Value", 20, "right")] },
  "14.3": { table: "erp_time_logs", columns: [col("employee_number", "Emp#", 8), col("hours", "Hours", 8, "right"), col("overtime_hours", "OT", 8, "right")], limit: 25 },
  "14.4": { table: "erp_sales_view", columns: [col("employee_number", "Emp#", 8), col("gross_profit", "GP", 12, "right")], limit: 30 },
  "14.5": { table: "erp_install_view", columns: [col("technician", "Installer", 18), col("billed_hours", "Flagged", 9, "right"), col("flat_rate_bonus", "Bonus", 10, "right")], limit: 25 },
  "14.6": { lines: ["PAY PERIOD      : 2026-11-23 through 2026-12-06", "STATUS          : OPEN", "", "Run 14.3 to review hours before locking.", "Locking writes the period to erp_gl_entries and blocks edits."] },
  "15.1": { custom: "daily-sales", columns: [col("metric", "Metric", 34), col("value", "Value", 20, "right")] },
  "15.2": {
    table: "erp_audit_logs",
    columns: [col("created_at", "When", 20), col("employee_number", "Emp#", 8), col("action", "Action", 20), col("detail", "Detail", 26)],
    order: { column: "created_at", ascending: false },
    limit: 40,
  },
  "15.3": {
    form: [{ name: "confirm", label: "Recalculate rollups", value: "YES", editable: true, maxLength: 4, options: ["YES", "NO"] }],
    action: "rollup.recalc",
    submitLabel: "Rebuild on-hand / on-order / sales buckets",
    lines: ["Rebuilds erp_inventory.on_hand from stock_by_store,", "then refreshes vendor and product-code sales buckets."],
  },
  "15.4": { lines: ["Closed quotes older than 180 days : 0", "Void log entries                  : 0", "Temporary batches                 : 0", "", "Nothing is purged until you press Enter on the form."] },
  "15.5": { lines: ["Last full snapshot : (none this session)", "Last daily export  : (none this session)", "", "Snapshots are taken server-side; the terminal only requests them."] },
  "15.6": { lines: ["CYR  ->  LYR  : ready", "LYR  ->  2YR  : ready", "", "Run at fiscal year end only."] },
  "15.7": { lines: ["Fiscal period : 2026-12 (open)", "Last closed   : 2026-11", "", "Closing locks inventory valuation and journal posting."] },
  "15.8": {
    table: "erp_user_credentials",
    columns: [col("employee_number", "Emp#", 8), col("store_code", "Store", 8), col("erp_role", "Role", 16), col("erp_active", "Active", 8)],
    limit: 40,
  },
  "16.1": {
    table: "erp_warranty_claims",
    columns: [col("claim_number", "Claim", 14), col("customer_name", "Customer", 22), col("serial_number", "Serial", 16), col("status", "Status", 14)],
    order: { column: "created_at", ascending: false },
    limit: 25,
  },
  "16.2": { table: "erp_warranty_claims", columns: [col("claim_number", "Claim", 14), col("diagnosis", "Diagnosis", 40), col("status", "Status", 12)], limit: 25 },
  "16.3": { table: "erp_warranty_claims", columns: [col("claim_number", "Claim", 14), col("serial_number", "Serial", 16), col("loaner_serial", "Loaner", 16)], limit: 25 },
  "16.4": { table: "erp_warranty_claims", columns: [col("claim_number", "Claim", 14), col("serial_number", "Serial", 16), col("bin", "Bin", 10)], limit: 25 },
  "16.5": { table: "erp_warranty_claims", columns: [col("claim_number", "Claim", 14), col("vendor_code", "Vendor", 8), col("rma_number", "RMA", 14), col("status", "Status", 12)], limit: 25 },
  "16.6": { table: "erp_warranty_claims", columns: [col("claim_number", "Claim", 14), col("credit_amount", "Credit", 12, "right"), col("status", "Status", 12)], limit: 25 },
  "17.1": { table: "erp_gl_entries", columns: [col("account_code", "Account", 10), col("memo", "Description", 38), col("debit", "Debit", 10, "right")], limit: 30 },
  "17.2": { table: "erp_gl_entries", columns: [col("entry_number", "Batch", 12), col("batch_type", "Type", 12), col("debit", "Debit", 10, "right"), col("credit", "Credit", 10, "right")], limit: 25 },
  "17.3": { table: "erp_gl_entries", columns: [col("entry_number", "Entry", 12), col("account_code", "Account", 10), col("memo", "Memo", 34), col("status", "Status", 10)], limit: 25 },
  "17.4": { table: "erp_gl_entries", columns: [col("entry_number", "Deposit", 12), col("memo", "Bank", 34), col("debit", "Amount", 12, "right")], limit: 25 },
  "17.5": { table: "erp_gl_entries", columns: [col("entry_number", "Statement", 12), col("account_code", "Account", 10), col("status", "Reconciled", 12)], limit: 25 },
  "17.6": { custom: "daily-sales", columns: [col("metric", "Metric", 34), col("value", "Value", 20, "right")] },
  "18.1": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Client", 26), col("account_type", "Type", 12), col("terms", "Terms", 10)], limit: 25 },
  "18.2": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Client", 26), col("vehicle_count", "Vehicles", 9, "right")], limit: 25 },
  "18.3": { table: "erp_fleet_accounts", columns: [col("account_number", "Account", 12), col("name", "Client", 26), col("po_required", "PO Req", 8), col("discount_tier", "Tier", 10)], limit: 25 },
  "18.4": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("fleet_account", "Fleet", 18), col("status", "Status", 12), col("estimated_total", "Total", 10, "right")], limit: 25 },
  "18.5": { table: "erp_install_view", columns: [col("work_order_number", "WO", 12), col("mobile_dispatch", "Dispatch", 16), col("scheduled_at", "Scheduled", 18)], limit: 25 },
  "19.1": { table: "erp_sections", columns: [col("store_code", "Store", 8), col("description", "Section", 24), col("last_sync_at", "Last Sync", 18)], limit: 25 },
  "19.2": { table: "erp_purchase_orders", columns: [col("po_number", "PO", 14), col("transmit_status", "EDI", 12), col("vendor_code", "Vendor", 8)], limit: 25 },
  "19.3": { table: "erp_special_orders", columns: [col("spec_number", "Spec#", 14), col("origin", "Origin", 10), col("customer_name", "Customer", 22), col("status", "Status", 12)], limit: 25 },
  "19.4": { lines: ["02:00  Daily sales rollup", "02:15  Inventory sync (DEN -> LKW -> AUR -> WST)", "03:00  Vendor price file poll", "04:00  Statement and past-due queue", "", "All jobs are server-side; the terminal only displays status."] },
  "19.5": { table: "erp_vendors", columns: [col("code", "Vendor", 8), col("name", "Integration", 26), col("stock_feed", "Feed", 12), col("last_polled_at", "Last Poll", 18)], limit: 25 },
  "20.1": { lines: ["INCLUDE  : section_code = 'AMPS'", "INCLUDE  : store_code = 'DEN'", "OMIT     : cost = 0", "", "Saved specifications are available in 20.4."] },
  "20.2": { lines: ["SORT 1  : vendor_code", "SORT 2  : product_code", "SUBTOTAL: vendor_code", "", "Press F4 to pick a field."] },
  "20.3": { lines: ["COLUMNS : product_code, description, on_hand, retail_price", "WIDTH   : 80", "", "Press F4 to add or remove a column."] },
  "20.4": { lines: ["No saved reports on this terminal yet.", "", "Run 20.1 through 20.3, then save to add one."] },
  "20.5": { lines: ["QUEUE   : empty", "", "Exports are generated server-side and downloaded from Admin Tools."] },
};

function deniedView(id: string, title: string, mode: ErpMode): ErpView {
  return {
    id,
    title,
    mode,
    instructions: "Access denied.",
    message: {
      text: "CPF9802 - Not authorized to this screen. Insufficient security level.",
      tone: "error",
    },
  };
}

function menuView(node: ErpMenuNode, role: ErpRole): ErpView {
  const options = sortedChildren(node)
    .filter((child) => canOpenErpSection(role, child.id))
    .map((child) => ({
      id: child.id.split(".").pop() ?? child.id,
      title: child.title,
      go: child.go,
    }));

  return {
    id: node.id,
    title: node.title,
    mode: "VIEW",
    instructions: "Choose a screen.",
    options,
    more: options.length > 24,
  };
}

function formatRow(row: Record<string, unknown>, columns: ErpColumn[]): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const column of columns) {
    const value = row[column.key];
    if (value === null || value === undefined) out[column.key] = "";
    else if (typeof value === "number") out[column.key] = column.align === "right" ? Number(value.toFixed(2)) : value;
    else if (typeof value === "boolean") out[column.key] = value ? "Y" : "N";
    else if (typeof value === "object") out[column.key] = JSON.stringify(value);
    else out[column.key] = String(value).slice(0, 80);
  }
  return out;
}

function errorText(error: { code?: string; message?: string } | null): string {
  if (!error) return "";
  if (error.code === "42P01") return "CPF4131 - File not found. Run 15.8 to verify the ERP migration.";
  if (error.code === "42501") return "CPF9801 - Object not authorized.";
  return `CPF9898 - ${error.message ?? "Unexpected database error."}`;
}

async function genericTable(def: ScreenDef, session: ErpSessionLike, q: string, view: ErpView): Promise<ErpView> {
  const columns = (def.columns ?? []).filter((column) => {
    if (canSeeCost(session.role)) return true;
    return !["cost", "gross_profit", "margin", "unit_cost"].includes(column.key);
  });

  if (!def.table) return { ...view, columns, rows: [], message: { text: "No file is attached to this screen.", tone: "info" } };

  let query = supabaseAdmin.from(def.table).select("*").limit(def.limit ?? 25);
  if (def.order) query = query.order(def.order.column, { ascending: def.order.ascending ?? false });
  if (q && def.search?.length) {
    query = query.or(def.search.map((field) => `${field}.ilike.%${q.replace(/[%_,]/g, "")}%`).join(","));
  }

  const { data, error } = await query;
  if (error) {
    return { ...view, columns, rows: [], message: { text: errorText(error), tone: "error" } };
  }

  return {
    ...view,
    columns,
    rows: (data ?? []).map((row) => formatRow(row as Record<string, unknown>, columns)),
    message: (data ?? []).length
      ? undefined
      : { text: q ? `No records match "${q}".` : "No records found for this selection.", tone: "info" },
  };
}

async function inventoryScreen(session: ErpSessionLike, q: string, view: ErpView): Promise<ErpView> {
  const showCost = canSeeCost(session.role);
  const columns: ErpColumn[] = [
    col("product_code", "Product", 11),
    col("vendor_code", "Vnd", 5),
    col("description", "Description", 30),
    col(`stock_${session.store}`, session.store, 6, "right"),
    col("retail_price", "Retail", 9, "right"),
    ...(showCost ? [col("cost", "Cost", 9, "right")] : []),
    col("map_price", "MAP", 8, "right"),
  ];

  let query = supabaseAdmin.from("erp_catalog_view").select("*").order("product_code", { ascending: true }).limit(50);
  if (q) query = query.or(["product_code", "description", "model_number", "vendor_code"].map((f) => `${f}.ilike.%${q.replace(/[%_,]/g, "")}%`).join(","));
  const { data, error } = await query;
  if (error) return { ...view, columns, rows: [], message: { text: errorText(error), tone: "error" } };

  const rows = (data ?? []).map((row) => {
    const record = row as Record<string, unknown>;
    return formatRow(
      {
        ...record,
        [`stock_${session.store}`]: stockAt(record, session.store),
        cost: money(record.cost),
        retail_price: money(record.retail_price),
        map_price: money(record.map_price),
      },
      columns
    );
  });

  return {
    ...view,
    columns,
    rows,
    message: rows.length ? undefined : { text: q ? `No item matches "${q}".` : "Enter a keyword in the search field.", tone: "info" },
  };
}

async function customersScreen(q: string, view: ErpView): Promise<ErpView> {
  const columns = [
    col("name", "Customer", 24),
    col("phone", "Phone", 15),
    col("email", "Email", 26),
    col("vehicle_ymm", "Vehicle", 20),
  ];
  let query = supabaseAdmin.from("erp_customer_view").select("*").limit(25);
  if (q) query = query.or(["name", "phone", "email"].map((f) => `${f}.ilike.%${q.replace(/[%_,]/g, "")}%`).join(","));
  const { data, error } = await query;
  if (error) return { ...view, columns, rows: [], message: { text: errorText(error), tone: "error" } };
  return {
    ...view,
    columns,
    rows: (data ?? []).map((row) => formatRow(row as Record<string, unknown>, columns)),
    message: (data ?? []).length ? undefined : { text: "No customer matches that search.", tone: "info" },
  };
}

async function credentialsScreen(view: ErpView): Promise<ErpView> {
  const columns = [
    col("employee_number", "Emp#", 7),
    col("full_name", "Staff Member", 22),
    col("store_code", "Store", 6),
    col("erp_role", "ERP Role", 16),
    col("commission_tier", "Comm %", 7, "right"),
    col("erp_active", "Active", 7),
  ];
  // Every staff profile is listed, not only the ones that already have a
  // credential row: staff created from the console still have to appear here
  // so a PIN can be issued against their name.
  const [staffResult, credResult] = await Promise.all([
    supabaseAdmin
      .from("profiles")
      .select("id, full_name, email, role")
      .in("role", STAFF_ROLES)
      .order("full_name", { ascending: true })
      .limit(100),
    supabaseAdmin
      .from("erp_user_credentials")
      .select("*")
      .order("employee_number", { ascending: true })
      .limit(100),
  ]);

  const error = staffResult.error ?? credResult.error;
  if (error) return { ...view, columns, rows: [], message: { text: errorText(error), tone: "error" } };

  const credentials = new Map<string, Record<string, unknown>>();
  for (const credential of credResult.data ?? []) {
    credentials.set(String(credential.user_id ?? ""), credential as Record<string, unknown>);
  }

  const rows = (staffResult.data ?? []).map((profile) => {
    const credential = credentials.get(String(profile.id));
    return formatRow(
      {
        employee_number: credential?.employee_number ?? "—",
        full_name: profile.full_name ?? profile.email ?? "",
        store_code: credential?.store_code ?? "—",
        erp_role: credential?.erp_role ?? defaultErpRole(profile.role) ?? "—",
        commission_tier: credential?.commission_tier ?? 0,
        erp_active: credential ? (credential.erp_active ? "YES" : "NO") : "NO PIN",
      },
      columns
    );
  });

  return {
    ...view,
    columns,
    rows,
    message: rows.length
      ? { text: "Staff without a PIN row show NO PIN; enter their email above to issue one.", tone: "info" }
      : { text: "No staff profiles yet.", tone: "info" },
  };
}

async function dailySales(session: ErpSessionLike, view: ErpView, title: string): Promise<ErpView> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const { data, error } = await supabaseAdmin
    .from("erp_sales_view")
    .select("total, tax, gross_profit, tender, status")
    .eq("store_code", session.store)
    .gte("created_at", start.toISOString());

  if (error) return { ...view, columns: view.columns, rows: [], message: { text: errorText(error), tone: "error" } };

  const rows = data ?? [];
  const liveRows = rows.filter((r) => r.status !== "VOID");
  const sales = liveRows.reduce((sum, r) => sum + Number(r.total || 0), 0);
  const tax = liveRows.reduce((sum, r) => sum + Number(r.tax || 0), 0);
  const gp = liveRows.reduce((sum, r) => sum + Number(r.gross_profit || 0), 0);
  // Group by the real tender recorded on each sale. Store credit, gift cards,
  // checks and financing must not be lumped in with cash.
  const tenderTotals = new Map<string, number>();
  for (const row of liveRows) {
    const key = String(row.tender ?? "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, " ") || "UNKNOWN";
    tenderTotals.set(key, (tenderTotals.get(key) ?? 0) + Number(row.total || 0));
  }

  const metrics: [string, string][] = [
    ["Invoices", String(liveRows.length)],
    ["Sales", `$${sales.toFixed(2)}`],
    ["Sales tax", `$${tax.toFixed(2)}`],
    ["Gross profit", `$${gp.toFixed(2)}`],
    ["GP percent", `${sales ? ((gp / sales) * 100).toFixed(2) : "0.00"} %`],
    ...[...tenderTotals.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tender, total]): [string, string] => [`${tender} tender`, `$${total.toFixed(2)}`]),
    ["Store", session.store],
  ];

  return {
    ...view,
    title,
    mode: "VIEW",
    columns: view.columns,
    rows: metrics.map(([metric, value]) => ({ metric, value })),
    message: rows.length ? undefined : { text: "No invoices posted for this store today.", tone: "info" },
  };
}

async function mockNumbers(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const dayOfMonth = now.getDate();

  let query = supabaseAdmin
    .from("erp_sales_view")
    .select("employee_number, total, gross_profit, status")
    .gte("created_at", monthStart.toISOString());

  if (session.role === "SALESPERSON") query = query.eq("employee_number", session.emp);

  const { data, error } = await query;
  if (error) return { ...view, columns: [], rows: [], message: { text: errorText(error), tone: "error" } };

  const byRep = new Map<string, { sales: number; gp: number; count: number }>();
  for (const row of data ?? []) {
    if (row.status === "VOID") continue;
    const key = String(row.employee_number ?? "—");
    const entry = byRep.get(key) ?? { sales: 0, gp: 0, count: 0 };
    entry.sales += Number(row.total || 0);
    entry.gp += Number(row.gross_profit || 0);
    entry.count += 1;
    byRep.set(key, entry);
  }

  const tiers = new Map<string, number>();
  const { data: creds } = await supabaseAdmin.from("erp_user_credentials").select("employee_number, commission_tier");
  for (const cred of creds ?? []) tiers.set(String(cred.employee_number), Number(cred.commission_tier || 0));

  const columns = [
    col("employee_number", "Emp#", 7),
    col("mtd_sales", "MTD Sales", 11, "right"),
    col("mtd_gp", "MTD GP", 10, "right"),
    col("projected", "Projected", 11, "right"),
    col("tier", "Tier %", 7, "right"),
    col("commission", "Commission", 11, "right"),
    col("invoices", "Inv", 5, "right"),
  ];

  const rows = [...byRep.entries()].map(([employee_number, value]) => {
    const projected = dayOfMonth ? (value.sales / dayOfMonth) * daysInMonth : 0;
    const tier = tiers.get(employee_number) ?? 0;
    return {
      employee_number,
      mtd_sales: value.sales.toFixed(2),
      mtd_gp: value.gp.toFixed(2),
      projected: projected.toFixed(2),
      tier: tier.toFixed(2),
      commission: ((projected * tier) / 100).toFixed(2),
      invoices: value.count,
    };
  });

  rows.sort((a, b) => Number(b.projected) - Number(a.projected));

  return {
    ...view,
    columns,
    rows,
    message: rows.length
      ? { text: `Projection = MTD / ${dayOfMonth} x ${daysInMonth} days. Commission from erp_user_credentials.commission_tier.`, tone: "info" }
      : { text: "No posted invoices this month yet.", tone: "info" },
  };
}

async function restock(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  const weeks = 4;
  const { data, error } = await supabaseAdmin
    .from("erp_catalog_view")
    .select("product_code, description, vendor_code, stock_by_store, rolling_sales, cost")
    .limit(40);

  if (error) return { ...view, columns: [], rows: [], message: { text: errorText(error), tone: "error" } };

  const columns = [
    col("product_code", "Product", 11),
    col("vendor_code", "Vnd", 5),
    col("description", "Description", 28),
    col("on_hand", "OnHand", 7, "right"),
    col("weekly", "Wkly", 8, "right"),
    col("recommend", "Order", 8, "right"),
  ];

  const rows = (data ?? []).map((row) => {
    const record = row as Record<string, unknown>;
    const rolling = (record.rolling_sales ?? {}) as { cyr?: number };
    const weekly = Number(rolling.cyr || 0) / 52;
    const onHand = stockAt(record, session.store);
    return {
      product_code: String(record.product_code ?? ""),
      vendor_code: String(record.vendor_code ?? ""),
      description: String(record.description ?? "").slice(0, 28),
      on_hand: onHand,
      weekly: weekly.toFixed(1),
      recommend: Math.max(0, Math.ceil(weekly * weeks) - onHand),
    };
  });

  rows.sort((a, b) => b.recommend - a.recommend);

  return {
    ...view,
    columns,
    rows,
    message: { text: `${weeks} weeks of supply, computed from rolling_sales.cyr / 52.`, tone: "info" },
  };
}

async function punch(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const { data } = await supabaseAdmin
    .from("erp_time_logs")
    .select("clock_in, clock_out, break_minutes, hours")
    .eq("employee_number", session.emp)
    .gte("clock_in", start.toISOString())
    .order("clock_in", { ascending: false });

  const open = (data ?? []).find((row) => !row.clock_out);
  const columns = [
    col("clock_in", "Punch In", 22),
    col("clock_out", "Punch Out", 22),
    col("hours", "Hours", 8, "right"),
  ];

  return {
    ...view,
    columns,
    rows: (data ?? []).map((row) => formatRow(row as Record<string, unknown>, columns)),
    message: open
      ? { text: `You are clocked in since ${new Date(open.clock_in).toLocaleTimeString()}. Enter PUNCH OUT to close the shift.`, tone: "success" }
      : { text: "You are clocked out. Enter PUNCH IN to start the shift.", tone: "info" },
  };
}

async function timecard(session: ErpSessionLike, view: ErpView, all: boolean): Promise<ErpView> {
  const since = new Date();
  since.setDate(since.getDate() - 14);
  let query = supabaseAdmin
    .from("erp_time_logs")
    .select("employee_number, clock_in, clock_out, hours, break_minutes")
    .gte("clock_in", since.toISOString())
    .order("clock_in", { ascending: false })
    .limit(60);
  if (!all || session.role === "SALESPERSON" || session.role === "INSTALLER") query = query.eq("employee_number", session.emp);

  const { data, error } = await query;
  if (error) return { ...view, columns: [], rows: [], message: { text: errorText(error), tone: "error" } };

  const columns = [
    col("employee_number", "Emp#", 7),
    col("clock_in", "Clock In", 20),
    col("clock_out", "Clock Out", 20),
    col("hours", "Hours", 7, "right"),
    col("break_minutes", "Break", 6, "right"),
  ];

  const total = (data ?? []).reduce((sum, row) => sum + Number(row.hours || 0), 0);

  return {
    ...view,
    columns,
    rows: (data ?? []).map((row) => formatRow(row as Record<string, unknown>, columns)),
    message: { text: `${(total as number).toFixed(2)} hours in the last 14 days.`, tone: "info" },
  };
}

async function clockedIn(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const { data, error } = await supabaseAdmin
    .from("erp_time_logs")
    .select("employee_number, clock_in, break_minutes")
    .eq("store_code", session.store)
    .gte("clock_in", start.toISOString())
    .is("clock_out", null);

  if (error) return { ...view, columns: [], rows: [], message: { text: errorText(error), tone: "error" } };

  const columns = [col("employee_number", "Emp#", 8), col("clock_in", "Clocked In", 22), col("minutes", "Minutes", 8, "right")];
  const now = Date.now();

  return {
    ...view,
    columns,
    rows: (data ?? []).map((row) => ({
      employee_number: String(row.employee_number),
      clock_in: new Date(row.clock_in).toLocaleTimeString(),
      minutes: Math.round((now - new Date(row.clock_in).getTime()) / 60000),
    })),
    message: (data ?? []).length ? undefined : { text: "Nobody is clocked in at this store.", tone: "info" },
  };
}

async function bayBoard(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  // The board shows the current week, not only the current day: website
  // bookings arrive on their own dates, and a today-only filter left the bay
  // looking empty even with 600 installs on file.
  const since = new Date();
  since.setDate(since.getDate() - 7);
  since.setHours(0, 0, 0, 0);
  const { data, error } = await supabaseAdmin
    .from("erp_install_view")
    .select("work_order_number, vehicle_ymm, bay, technician, status, scheduled_at, source")
    .eq("store_code", session.store)
    .gte("scheduled_at", since.toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(30);

  if (error) return { ...view, columns: [], rows: [], message: { text: errorText(error), tone: "error" } };

  const columns = [
    col("bay", "Bay", 5),
    col("work_order_number", "WO", 11),
    col("vehicle_ymm", "Vehicle", 24),
    col("technician", "Technician", 16),
    col("status", "Status", 13),
    col("source", "Src", 5),
  ];

  return {
    ...view,
    columns,
    rows: (data ?? []).map((row) => {
      const record = row as Record<string, unknown>;
      return formatRow(
        {
          ...record,
          bay: record.bay ? String(record.bay) : "—",
          source: record.source === "SITE" ? "BKG" : "ERP",
        },
        columns
      );
    }),
    message: (data ?? []).length
      ? undefined
      : { text: "No installs or bookings scheduled in the last 7 days.", tone: "info" },
  };
}

async function workOrders(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  const { data, error } = await supabaseAdmin
    .from("erp_install_view")
    .select("work_order_number, vehicle_ymm, bay, technician, status, labor_hours, estimated_total")
    .eq("store_code", session.store)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) return { ...view, columns: [], rows: [], message: { text: errorText(error), tone: "error" } };

  const columns = [
    col("work_order_number", "WO", 11),
    col("vehicle_ymm", "Vehicle", 22),
    col("bay", "Bay", 4),
    col("technician", "Tech", 14),
    col("status", "Status", 12),
    col("labor_hours", "Hrs", 5, "right"),
    col("estimated_total", "Estimate", 9, "right"),
  ];

  return { ...view, columns, rows: (data ?? []).map((row) => formatRow(row as Record<string, unknown>, columns)) };
}

async function openPos(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  const { data, error } = await supabaseAdmin
    .from("erp_purchase_orders")
    .select("po_number, vendor_code, po_type, costing_method, status, total, eta")
    .eq("store_code", session.store)
    .neq("status", "CLOSED")
    .order("created_at", { ascending: false })
    .limit(25);

  if (error) return { ...view, columns: [], rows: [], message: { text: errorText(error), tone: "error" } };

  const columns = [
    col("po_number", "PO", 12),
    col("vendor_code", "Vnd", 5),
    col("po_type", "Type", 5),
    col("costing_method", "Cost", 5),
    col("status", "Status", 11),
    col("eta", "ETA", 11),
    col("total", "Total", 10, "right"),
  ];

  return {
    ...view,
    columns,
    rows: (data ?? []).map((row) => formatRow(row as Record<string, unknown>, columns)),
    message: (data ?? []).length ? undefined : { text: "No open purchase orders for this store.", tone: "info" },
  };
}

/** Days left before the ticket expires, counted from the day it was held. */
function expiresLabel(from: string | null | undefined): string {
  if (!from) return "";
  const ageDays = (Date.now() - new Date(from).getTime()) / 86400000;
  const left = HOLD_MAX_AGE_DAYS - ageDays;
  if (left <= 0) return "due";
  if (left < 1) return "today";
  return `${Math.ceil(left)}d`;
}

function ageLabel(from: string | null | undefined): string {
  if (!from) return "";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(from).getTime()) / 60000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

/**
 * 1.2 Recall / Hold Open Ticket.
 *
 * One queue, two real sources: counter tickets parked from 1.1, and paid-ready
 * work the customer started online. A booking row is pulled onto the counter
 * before parts can be added to it.
 */
async function heldTickets(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  // Clear the tickets nobody came back for before the queue is read, so the
  // reserved parts are back on the shelf and the list shows only live work.
  const sweep = await expireHeldTickets(session.store);

  const columns = [
    col("ref", "Ticket", 12),
    col("kind", "Type", 6),
    col("customer", "Customer", 16),
    col("vehicle", "Vehicle", 14),
    col("total", "Total", 8, "right"),
    col("lines", "Ln", 3, "right"),
    col("age", "Age", 4, "right"),
    col("expires", "Expires", 7, "right"),
    col("holder", "Holder", 8),
    col("status", "Status", 9),
  ];

  const [holdsResult, bookingsResult] = await Promise.all([
    supabaseAdmin
      .from("erp_held_tickets")
      .select("hold_number, customer_name, customer_phone, vehicle_ymm, subtotal, tax, total, items, status, recalled_by, recalled_at, booking_id, created_at")
      .eq("store_code", session.store)
      .in("status", ["HELD", "RECALLED"])
      .order("created_at", { ascending: false })
      .limit(30),
    supabaseAdmin
      .from("bookings")
      .select("id, customer_legal_name, customer_number, vehicle_year, vehicle_make, vehicle_model, status, payment_status, total_amount, created_at")
      .not("status", "in", "(cancelled,canceled,completed,complete,refunded)")
      .order("created_at", { ascending: false })
      .limit(15),
  ]);

  const error = holdsResult.error ?? bookingsResult.error;
  if (error) {
    const missingHoldTable = error.code === "42P01";
    return {
      ...view,
      columns,
      rows: [],
      message: { text: missingHoldTable ? HOLD_TABLE_MISSING : errorText(error), tone: "error" },
    };
  }

  const holds = holdsResult.data ?? [];
  const pulledBookings = new Set(holds.map((row) => String(row.booking_id ?? "")).filter(Boolean));

  const rows: Record<string, string | number | null>[] = holds.map((row) => ({
    ref: String(row.hold_number ?? ""),
    kind: "TICKET",
    customer: String(row.customer_name ?? "WALK-IN"),
    vehicle: String(row.vehicle_ymm ?? ""),
    total: Number(Number(row.total ?? 0).toFixed(2)),
    lines: Array.isArray(row.items) ? (row.items as unknown[]).length : 0,
    age: ageLabel(row.created_at),
    expires: expiresLabel(row.created_at),
    holder: row.status === "RECALLED" ? String(row.recalled_by ?? "—") : "—",
    status: String(row.status ?? "HELD"),
    hold_number: String(row.hold_number ?? ""),
  }));

  const bookingRows: Record<string, string | number | null>[] = (bookingsResult.data ?? [])
    .filter((row) => !pulledBookings.has(String(row.id)))
    .map((row) => ({
      ref: `BKG-${String(row.id).replace(/-/g, "").slice(0, 8).toUpperCase()}`,
      kind: "BOOKING",
      customer: String(row.customer_legal_name ?? "Customer"),
      vehicle: [row.vehicle_year, row.vehicle_make, row.vehicle_model].filter(Boolean).join(" "),
      total: Number(Number(row.total_amount ?? 0).toFixed(2)),
      lines: "",
      age: ageLabel(row.created_at),
      expires: "",
      holder: "—",
      status: `SITE ${String(row.status ?? "").toUpperCase()}`.trim(),
      booking_id: String(row.id),
    }));

  const all = [...rows, ...bookingRows];
  const recalled = rows.filter((row) => row.status === "RECALLED").length;

  // The operator who holds a ticket sees what is on it before posting it.
  const onCounter = holds.find((row) => row.status === "RECALLED" && String(row.recalled_by ?? "") === session.emp);
  const counterLines: string[] = [];
  if (onCounter) {
    const items = (Array.isArray(onCounter.items) ? onCounter.items : []) as {
      product_code?: string;
      description?: string;
      qty?: number;
      line_total?: number;
    }[];
    counterLines.push(
      `ON YOUR COUNTER : ${onCounter.hold_number}   ${onCounter.customer_name ?? "WALK-IN"}   ${onCounter.vehicle_ymm ?? ""}`
    );
    for (const item of items) {
      counterLines.push(
        `  ${String(item.qty ?? 0).padStart(3)} x ${String(item.product_code ?? "").padEnd(12)} ${String(item.description ?? "").slice(0, 30).padEnd(32)} $${Number(item.line_total ?? 0).toFixed(2)}`
      );
    }
    counterLines.push(
      `      SUBTOTAL $${Number(onCounter.subtotal ?? 0).toFixed(2)}   TAX $${Number(onCounter.tax ?? 0).toFixed(2)}   TOTAL $${Number(onCounter.total ?? 0).toFixed(2)}`
    );
    if (!items.length) counterLines.push("      No lines yet. Use ADD LINE, then CONVERT.");
  }

  return {
    ...view,
    columns,
    rows: all,
    lines: counterLines.length ? counterLines : view.lines,
    message: all.length
      ? {
          text: `${rows.length} held ticket(s), ${recalled} recalled at the counter, ${bookingRows.length} online booking(s) not yet pulled in. A ticket expires after ${HOLD_MAX_AGE_DAYS} days and gives its parts back to stock${sweep.expired ? `; ${sweep.expired} ticket(s) expired just now` : ""}.`,
          tone: "info",
        }
      : {
          text: sweep.expired
            ? `No held tickets and no open online bookings. ${sweep.expired} old ticket(s) expired and released their parts.`
            : "No held tickets and no open online bookings for this store.",
          tone: "info",
        },
  };
}

/**
 * 1.3 Return / Exchange / Credit Memo.
 *
 * Two lists in one queue: the invoices a manager can return against, and the
 * returns already posted today. A row fills the invoice field; the manager then
 * picks the line, the quantity and how the money goes back.
 */
async function returnsScreen(session: ErpSessionLike, view: ErpView): Promise<ErpView> {
  const columns = [
    col("ref", "Ref", 15),
    col("kind", "Type", 7),
    col("customer", "Customer", 18),
    col("product", "Product", 12),
    col("qty", "Qty", 4, "right"),
    col("total", "Amount", 9, "right"),
    col("tender", "Tender", 12),
    col("age", "When", 6, "right"),
    col("status", "Status", 9),
  ];

  const [salesResult, returnsResult] = await Promise.all([
    supabaseAdmin
      .from("erp_sales")
      .select("invoice_number, customer_name, total, tender, status, created_at")
      .eq("store_code", session.store)
      .eq("status", "POSTED")
      .order("created_at", { ascending: false })
      .limit(25),
    supabaseAdmin
      .from("erp_returns")
      .select("return_number, invoice_number, customer_name, product_code, qty, refund_total, refund_tender, status, created_at")
      .eq("store_code", session.store)
      .order("created_at", { ascending: false })
      .limit(15),
  ]);

  const missingReturns = returnsResult.error?.code === "42P01";
  const hardError = salesResult.error ?? (missingReturns ? null : returnsResult.error);
  if (hardError) {
    return { ...view, columns, rows: [], message: { text: errorText(hardError), tone: "error" } };
  }

  const invoiceRows: Record<string, string | number | null>[] = (salesResult.data ?? []).map((row) => ({
    ref: String(row.invoice_number ?? ""),
    kind: "INVOICE",
    customer: String(row.customer_name ?? "WALK-IN"),
    product: "",
    qty: "",
    total: Number(Number(row.total ?? 0).toFixed(2)),
    tender: String(row.tender ?? ""),
    age: ageLabel(row.created_at),
    status: String(row.status ?? "POSTED"),
    invoice_number: String(row.invoice_number ?? ""),
  }));

  const returnRows: Record<string, string | number | null>[] = (returnsResult.data ?? []).map((row) => ({
    ref: String(row.return_number ?? ""),
    kind: "RETURN",
    customer: String(row.customer_name ?? "WALK-IN"),
    product: String(row.product_code ?? ""),
    qty: Number(row.qty ?? 0),
    total: Number(Number(row.refund_total ?? 0).toFixed(2)),
    tender: String(row.refund_tender ?? ""),
    age: ageLabel(row.created_at),
    status: String(row.status ?? "POSTED"),
    invoice_number: String(row.invoice_number ?? ""),
  }));

  const refunded = (returnsResult.data ?? []).reduce((sum, row) => sum + Number(row.refund_total ?? 0), 0);
  const rows = [...invoiceRows, ...returnRows];

  return {
    ...view,
    columns,
    rows,
    message: missingReturns
      ? { text: RETURN_TABLE_MISSING, tone: "error" }
      : {
          text: rows.length
            ? `${invoiceRows.length} posted invoice(s) to return against, ${returnRows.length} return(s) posted worth $${refunded.toFixed(2)}. A return posts only with a manager or administrator approval.`
            : "No posted invoices and no returns for this store yet. Post a sale on 1.1 first.",
          tone: "info",
        },
  };
}

export interface BuildScreenOptions {
  id: string;
  mode?: ErpMode;
  q?: string;
  session: ErpSessionLike;
  message?: { text: string; tone: "info" | "error" | "success" };
}

/**
 * Build the display file for an id. A screen the role may not open comes back
 * as a denied view carrying the CPF9802 message, so a direct URL cannot render
 * restricted data and the caller can log the attempt.
 */
export async function buildScreen(options: BuildScreenOptions): Promise<{ view: ErpView; denied: boolean; node: ErpNode | null }> {
  const mode = options.mode ?? "VIEW";
  const node = erpNode(options.id) ?? erpNode("MAIN");

  if (!node) {
    return {
      denied: false,
      node: null,
      view: {
        id: options.id,
        title: "Screen not found",
        mode,
        instructions: "Screen not found.",
        message: { text: `CPF0006 - Screen ${options.id} not found. Return to the ERP dashboard.`, tone: "error" },
      },
    };
  }

  if (!canOpenErpSection(options.session.role, node.id)) {
    return { denied: true, node, view: deniedView(node.id, node.title, mode) };
  }

  if (node.kind === "menu") {
    const view = menuView(node, options.session.role);
    return { denied: false, node, view: { ...view, message: options.message } };
  }

  const def = SCREEN_DEFS[node.id] ?? {};
  const base: ErpView = {
    id: node.id,
    title: node.title,
    mode,
    instructions: "Records on file for this screen.",
    columns: def.columns,
    fields: def.form,
    action: def.action,
    submitLabel: def.submitLabel,
    lines: def.lines,
    message: options.message,
  };

  let view = base;
  switch (def.custom) {
    case "inventory":
      view = await inventoryScreen(options.session, options.q ?? "", base);
      break;
    case "customers":
      view = await customersScreen(options.q ?? "", base);
      break;
    case "credentials":
      view = await credentialsScreen(base);
      break;
    case "daily-sales":
      view = await dailySales(options.session, base, node.title);
      break;
    case "mock-numbers":
      view = await mockNumbers(options.session, base);
      break;
    case "restock":
      view = await restock(options.session, base);
      break;
    case "punch":
      view = await punch(options.session, base);
      break;
    case "timecard":
      view = await timecard(options.session, base, node.id === "7.3");
      break;
    case "clocked-in":
      view = await clockedIn(options.session, base);
      break;
    case "bay-board":
      view = await bayBoard(options.session, base);
      break;
    case "work-orders":
      view = await workOrders(options.session, base);
      break;
    case "open-pos":
      view = await openPos(options.session, base);
      break;
    case "held-tickets":
      view = await heldTickets(options.session, base);
      break;
    case "returns":
      view = await returnsScreen(options.session, base);
      break;
    default:
      view = await genericTable(def, options.session, options.q ?? "", base);
  }

  if (!view.fields && mode === "NEW" && def.form) view.fields = def.form;
  return { denied: false, node, view };
}

/** Contextual UIM help for F1. */
export function helpText(node: ErpNode | null, role: ErpRole): string[] {
  if (!node) return ["No help is available for this screen."];
  const lines = [
    `${node.id}  ${node.title}`,
    "",
    node.kind === "screen" ? (node.note ?? "Operational display file.") : "Menu. Type an option number or a command.",
    "",
    `Your ERP role: ${role}`,
    "Commands: option number, dot path (2.26.32), GO <menu>, NEW, OLD, MOD, DEL, PRT.",
    "F1=Help  F3=Exit  F4=Prompt  F5=Refresh  F9=Retrieve  F12=Cancel  F16=Main menu  90=Sign off",
  ];
  if (node.kind === "menu") {
    lines.push("", "Options on this menu:");
    for (const child of sortedChildren(node).filter((c) => canOpenErpSection(role, c.id))) {
      lines.push(`  ${child.id.padEnd(8)} ${child.title}`);
    }
  }
  return lines;
}
