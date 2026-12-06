/**
 * The WordStock-style screen tree behind the terminal.
 *
 * Every MAIN option, sub-menu and data screen lives here so the menu, the
 * `GO` command, dot-path navigation and the role filter all read one source.
 * Screen ids are the dot paths customers type (`2.26.32`), and `go` is the
 * short alias (`GO REPS`).
 */

export interface ErpScreenNode {
  kind: "screen";
  id: string;
  title: string;
  go?: string;
  /** One-line description shown on the display file. */
  note?: string;
}

export interface ErpMenuNode {
  kind: "menu";
  id: string;
  title: string;
  go?: string;
  children: ErpNode[];
}

export type ErpNode = ErpScreenNode | ErpMenuNode;

const S = (id: string, title: string, note: string, go?: string): ErpScreenNode => ({
  kind: "screen",
  id,
  title,
  note,
  go,
});

const M = (id: string, title: string, go: string | undefined, children: ErpNode[]): ErpMenuNode => ({
  kind: "menu",
  id,
  title,
  go,
  children,
});

export const ERP_TREE: ErpNode[] = [
  M("1", "Point of Sale", "POS", [
    S("1.1", "Counter Invoice Entry", "Keyword citation search, SKU lookup, auto product-code discount/markup, split tender and receipt generation."),
    S("1.2", "Recall / Hold Open Ticket", "Pull a held ticket back onto the counter and continue the sale."),
    S("1.3", "Return / Exchange / Credit Memo", "Return against an invoice, exchange merchandise or issue a credit memo."),
    S("1.4", "Special Order & Customer Deposit", "Six-section special order with a deposit and a linked purchase order."),
    S("1.5", "Layaway & Install Deposit Management", "Layaway balances and installation deposits by customer."),
    S("1.6", "Custom Fabrication / Labor-Only Ticket", "Fabrication and labour with no stocked part on the ticket."),
    S("1.7", "Void / Line-Item Cancel", "Void an invoice or cancel a line; manager override is logged."),
    S("1.8", "Reprint / Email / Gift Receipt", "Reprint, email or gift a receipt for a closed invoice."),
    S("1.9", "Gift Card & Store Credit", "Issue a gift card or store credit and check a balance."),
    S("1.10", "Cash Drawer Count & Shift Closeout", "Count the drawer and close the shift."),
    S("1.11", "Store Cash Paid-Outs", "Record cash paid out of the drawer; manager or admin only."),
  ]),
  M("2", "Sales & Analytics", "SALES", [
    S("2.1", "Store Daily Sales Summary", "Today's invoices, tax, tender mix and gross profit for this store."),
    S("2.2", "Open Tickets & Quotes Queue", "Held tickets and open quotes waiting on the customer."),
    S("2.3", "Store Traffic & Quote Conversion", "Walk-in traffic against written and closed quotes."),
    S("2.4", "Void, Discount & Override Audit", "Every void, manual discount and manager override, with the reason code."),
    S("2.5", "Sales by Payment Tender & Financing", "Card, cash, financing and gift-card tender totals."),
    S("2.6", "Sales by Vehicle Make & Install Category", "Sales split by vehicle make and install category."),
    S("2.7", "Sales by Product & Section Code", "Sales by product code and section code for the period."),
    S("2.8", "Multi-Store Sales Comparison", "DEN, LKW, AUR and WST side by side."),
    M("2.26", "Salespeople & Roster", "REPS", [
      S("2.26.1", "Salesperson Directory & Quota Targets", "Roster with quota targets and hire dates."),
      S("2.26.2", "Daily Sales & Gross Profit by Rep", "Each rep's sales and gross profit for the day."),
      S("2.26.3", "Active Spiffs & Bonus Tracker", "Spiffs currently payable and their qualification."),
      S("2.26.4", "Install Attach-Rate by Rep", "Accessory and install attachment by rep."),
      S("2.26.5", "Quote-to-Close Conversion by Rep", "Quotes written against quotes closed, by rep."),
      S("2.26.32", "Monthly Mock Numbers & Commission Projection", "Month-to-date sales, projected month and commission at the rep's tier."),
    ]),
  ]),
  M("3", "Inventory Control", "INVCTL", [
    S("3.1", "Multi-Store Stock Inquiry", "Stock by store for a vendor, product, section or keyword."),
    S("3.2", "Inter-Store Stock Transfer Request", "Request and manifest a transfer between stores."),
    S("3.3", "Vehicle Harness & Dash-Kit Lookup", "Harness, dash kit and amp-wiring cross reference by vehicle."),
    S("3.4", "Receive Purchase Order", "Receiving batch that raises on-hand, lowers on-order and flags reserves."),
    S("3.5", "Vendor Return Order (RMA)", "Return merchandise to a vendor with an RMA authorisation."),
    S("3.6", "Physical Cycle Count & Variance", "Enter counts and review variances before posting."),
    S("3.7", "Stock Adjustment & Shrinkage", "Adjust on-hand with a reason code."),
    S("3.8", "Install Kits & Bundle Assemblies", "Bill of materials for kits and bundles."),
    S("3.9", "Serialized Item Lookup & Assignment", "Find a serial and assign it to an invoice or work order."),
    M("3.10", "Classification & Locations", "INVCLS", [
      S("3.10.1", "Vendor Master Maintenance", "Vendors with CE cost-entry or DE discount-entry defaults."),
      S("3.10.2", "Product Code Rules", "Taxability, auto-discount percent and auto-markup percent."),
      S("3.10.3", "Section Code & Store Bin Map", "Section codes and the bin/aisle map per store."),
    ]),
    S("3.11", "Core Charges & Open-Box Inventory", "Core charges, refurbished and open-box stock."),
    S("3.12", "Stock Movement & Item Audit Ledger", "Every movement against an item, newest first."),
  ]),
  M("4", "Customer, Vehicle & Serial Inquiries", "INQ", [
    S("4.1", "Customer Lookup & Purchase History", "Find a customer by name or phone; history and special-order status."),
    S("4.2", "Open Invoices, Layaways & Deposits", "Balances still owed by the customer."),
    S("4.3", "Vehicle Fitment & Install History", "Year/make/model fitment and previous installs."),
    S("4.4", "Serial & Manufacturer Warranty Lookup", "Serial number, invoice and manufacturer warranty."),
    S("4.5", "Wiring Notes, Flash & Tech Bulletins", "Vehicle wiring notes, Maestro/iDatalink flashes and bulletins."),
    S("4.6", "Vendor & Distributor Directory", "Vendor contacts, terms and representative."),
    S("4.7", "Distributor Stock & Price Check", "Distributor feed for stock and cost."),
    S("4.8", "Customer Merge & Duplicate Cleanup", "Merge duplicate customer records."),
  ]),
  M("5", "Reports", "RPTS", [
    S("5.1", "End-of-Day Cash Sheet & Z-Report", "Drawer, tender and Z totals for the business day."),
    S("5.2", "Card Batch, Financing & Settlement", "Card batches and financing settlement."),
    S("5.3", "Brand & Product Code Gross Margin", "Margin by brand and product code with CYR/LYR/2YR comparison."),
    S("5.4", "Below-Cost & MAP Violation Audit", "Sales under cost or under MAP."),
    S("5.5", "Restocking & Weeks-of-Supply", "Recommended order or return quantity for N weeks of supply."),
    S("5.6", "Slow-Moving, Overstock & Dead Stock", "Aged inventory with no recent sale."),
    S("5.7", "Shrinkage & Cycle-Count Variance", "Variance between counted and book quantity."),
    S("5.8", "Store Labour vs Sales & GP", "Payroll hours against sales and gross profit."),
    S("5.9", "Sales Tax Liability by Jurisdiction", "State, county, RTD and city tax liability."),
    S("5.10", "Commission & Spiff Liability", "Commission and spiff owed for the period."),
  ]),
  M("6", "Print Labels & Tags", "LABELS", [
    S("6.1", "Single SKU Shelf / Price Tag", "Print one shelf or price tag for a SKU."),
    S("6.2", "Batch Shelf, Receiving & Bin Labels", "Batch labels for shelves, receiving and bins."),
    S("6.3", "Customer Reserve Slips & Hold Tags", "Reserve slips and hold tags for special orders."),
    S("6.4", "Install Bay Vehicle Hang-Tag & Key Tag", "Hang tag and key tag for a vehicle in the bay."),
    S("6.5", "Bay Parts-Pull Tote & Bin Labels", "Parts-pull tote labels for a work order."),
    S("6.6", "Open-Box / Clearance Markdown Tags", "Markdown tags for open-box and clearance."),
  ]),
  M("7", "Time Clock", "CLOCK", [
    S("7.1", "Punch In / Punch Out", "Clock in or out; writes erp_time_logs."),
    S("7.2", "My Timecard & Hours Summary", "This pay period's punches and hours."),
    S("7.3", "Manager Timecard Edit & Override", "Edit a punch or add a missed one."),
    S("7.4", "Store Clocked-In Board", "Who is clocked in right now, and since when."),
    S("7.5", "Meal Break & Overtime Alert Log", "Missed breaks and overtime alerts."),
  ]),
  M("8", "Admin Tools", "ADMIN", [
    S("8.1", "Employee # & PIN Management", "Terminal credentials linked to website staff profiles."),
    S("8.2", "Item Master & Pricing Editor", "Retail and MAP pricing; cost for administrators."),
    S("8.3", "Store Locations & Tax Rates", "Store locations and their tax rates."),
    S("8.4", "Printer & Device Configuration", "Receipt, label, hang-tag and bay printer configuration."),
    S("8.5", "Role & Permission Matrix Inspector", "The live role matrix, as enforced."),
    S("8.6", "Active Terminal Sessions & Record Locks", "Signed-on terminals and record locks."),
    S("8.7", "Override Reason Codes & Void Thresholds", "Reason codes and the void threshold that needs approval."),
    S("8.8", "Payment Tender, Financing & Fee Rules", "Tender types, financing providers and fees."),
    S("8.9", "Holiday Calendar & Store Hours", "Holidays and operating hours by store."),
    S("8.10", "System Preferences & Terminal Defaults", "Terminal defaults and system preferences."),
  ]),
  M("9", "Install Bay", "BAY", [
    S("9.1", "Daily Bay Schedule & Bay Board", "Bays 1-6 with today's vehicles and technicians."),
    S("9.2", "Vehicle Check-In & Inspection", "Check-in, pre-install inspection and photo checklist."),
    S("9.3", "Install Labour & Parts Quick Quote", "Estimate labour and parts for an install."),
    S("9.4", "Work Order Detail & Tech Timer", "Work order lines, parts pull and the job timer."),
    S("9.5", "Technician Assignments & Certifications", "Bay assignment and MECP certification matrix."),
    S("9.6", "Custom Fabrication Sub-Tasks", "Fabrication and enclosure sub-tasks."),
    S("9.7", "Quality Check & Customer Sign-Off", "QC checklist, customer signature and POS handoff."),
    S("9.8", "Bay Utilization & Turnaround", "Utilisation, billed hours and turnaround."),
    S("9.9", "Comeback / Rework & Bay Warranty", "Rework and bay warranty log."),
    S("9.10", "Shop Supplies & Consumables", "Supplies and consumables used by the bay."),
  ]),
  M("10", "Accounts Receivable", "AR", [
    S("10.1", "Commercial / Fleet Account Lookup", "Commercial, fleet and dealership account lookup."),
    S("10.2", "Open AR Aging", "Current, 30, 60 and 90+ day aging."),
    S("10.3", "Post AR Payment & Remittance", "Apply a customer or account payment."),
    S("10.4", "Credit Limit, Terms & Holds", "Credit limit, terms and credit-hold overrides."),
    S("10.5", "AR Statements & Past-Due Notices", "Monthly statements and past-due notices."),
    S("10.6", "Finance Charge & Late Fee", "Assess finance charges and late fees."),
    S("10.7", "Credit Memos & Unapplied Cash", "Credit memos and unapplied cash."),
    S("10.8", "AR Adjustment & Bad Debt", "Adjustments and bad-debt write-offs."),
  ]),
  M("11", "Accounts Payable", "AP", [
    S("11.1", "Vendor Bills & Three-Way Match", "Bill against PO and receiving."),
    S("11.2", "AP Aging & Early-Pay Discounts", "Aging and the early-pay discount schedule."),
    S("11.3", "Schedule Vendor Check, Wire or ACH", "Schedule and record a vendor payment."),
    S("11.4", "Vendor Credits, Co-Op & Rebates", "Vendor credit memos, co-op funds and rebates."),
    S("11.5", "Recurring Expenses & Rent/Utilities", "Recurring store expenses."),
    S("11.6", "AP Payment History & Check Register", "Payment history and the check register."),
    S("11.7", "1099 Subcontractor & Vendor Tax", "1099 summary by vendor."),
  ]),
  M("12", "Purchasing", "PURCH", [
    S("12.1", "Create / Edit Purchase Order", "PO, WO, NO and UO with CE cost entry or DE discount entry."),
    S("12.2", "Transmit POs & Confirmation Queue", "Electronic transmission and vendor confirmation."),
    S("12.3", "Special Order to PO Consolidation", "Consolidate special orders and work the backorder queue."),
    S("12.4", "Suggested Reorder Generator", "Build a PO from the weeks-of-supply recommendation."),
    S("12.5", "Open POs & ETA Board", "Open purchase orders with ETAs."),
    S("12.6", "Drop-Ship & Warehouse Allocation", "Multi-store drop-ship and central allocation."),
    S("12.7", "Vendor Price File & MAP Import", "Import a vendor price and MAP catalog."),
    S("12.8", "Lead-Time, Fill-Rate & Cost Variance", "Vendor performance and cost variance."),
  ]),
  M("13", "Promotions & Pricing", "PROMO", [
    S("13.1", "Active Sales, Coupons & Promo Events", "Live promotions and coupon codes."),
    S("13.2", "Install & Bundle Pricing Rules", "Package and bundle pricing rules."),
    S("13.3", "Salesperson & Installer Spiffs", "Spiff programs and qualification."),
    S("13.4", "Commission Tier Rules", "Commission tiers by GP percent or volume."),
    S("13.5", "Fleet, Dealership & Service Discounts", "Discount tiers for fleet, dealership, military and first responders."),
    S("13.6", "Scheduled Price & MAP Change Queue", "Scheduled price and MAP changes."),
    S("13.7", "Clearance & Aged Markdown Rules", "Clearance and aged-inventory markdown rules."),
  ]),
  M("14", "Payroll", "PAY", [
    S("14.1", "Store Shift Schedule Builder", "Build the store shift schedule."),
    S("14.2", "Labour Hours vs Budget", "Hours against the store labour budget."),
    S("14.3", "Regular, Overtime, Holiday & PTO", "Hours by category."),
    S("14.4", "Commission, Spiff & Draw Worksheet", "Commission, spiff and draw worksheet."),
    S("14.5", "Installer Flagged Hours & Flat Rate", "Flagged hours and flat-rate bonus."),
    S("14.6", "Pay Period Lock & Payroll Export", "Lock the period and export payroll."),
  ]),
  M("15", "System Maintenance", "SYSMAINT", [
    S("15.1", "Month-End Valuation & GL Summary", "Inventory valuation and the GL summary."),
    S("15.2", "Security & RBAC Audit Log", "Blocked menu attempts and overrides."),
    S("15.3", "Recalculate Vendor / Product Rollups", "Rebuild on-hand, on-order and rolling sales buckets."),
    S("15.4", "Purge Closed Quotes & Temp Batches", "Purge old closed quotes, void logs and temporary batches."),
    S("15.5", "Backup Snapshot & Data Export", "Daily or full snapshot and export."),
    S("15.6", "Rolling Sales Bucket Rollover", "Roll CYR into LYR and LYR into 2YR."),
    S("15.7", "Fiscal Period Close & Lock", "Close and lock the fiscal month or year."),
    S("15.8", "Index, Migration & Seed Verification", "Verify indexes, migrations and seed data."),
  ]),
  M("16", "Warranty, RMA & Defectives", "RMA", [
    S("16.1", "Counter Warranty & Defect Intake", "Intake with serial number and invoice verification."),
    S("16.2", "Bench Test & Defect Diagnosis", "Bench test and technician diagnosis."),
    S("16.3", "Warranty Exchange & Loaner Tracking", "Over-the-counter exchange and loaners."),
    S("16.4", "Defective Quarantine & Salvage", "Quarantine bins and salvage/parts hold."),
    S("16.5", "Manufacturer RMA Claim", "Submit and track a manufacturer RMA."),
    S("16.6", "Vendor RMA Credit Reconciliation", "Reconcile RMA credits against AP."),
  ]),
  M("17", "General Ledger & Banking", "GL", [
    S("17.1", "Chart of Accounts & Departments", "Chart of accounts and store department mapping."),
    S("17.2", "Daily POS & Bay Journal Batch", "Review the automated journal batch."),
    S("17.3", "Manual Journal Entry", "Enter, modify and post a manual journal."),
    S("17.4", "Bank Deposit & Safe Drop", "Deposit log and safe drop reconciliation."),
    S("17.5", "Bank & Card Statement Reconciliation", "Reconcile bank and merchant statements."),
    S("17.6", "Trial Balance, P&L & Balance Sheet", "Financial statements by store."),
  ]),
  M("18", "Fleet, Dealership & Commercial", "FLEET", [
    S("18.1", "Dealership & Fleet Profiles", "Upfitting, dashcams, GPS and audio accounts."),
    S("18.2", "Fleet Vehicle Roster & VIN Intake", "Fleet vehicles and VIN batch intake."),
    S("18.3", "Contract Pricing & PO Billing", "Contract pricing and purchase-order billing rules."),
    S("18.4", "Batch Work Orders & Consolidated Invoicing", "Batch fleet work orders and one invoice."),
    S("18.5", "Sublet & Mobile Dispatch", "Sublet and on-site mobile dispatch schedule."),
  ]),
  M("19", "Multi-Store & EDI Communications", "CMN", [
    S("19.1", "Inter-Store Poll & Inventory Sync", "Poll status and stock sync across stores."),
    S("19.2", "Vendor EDI PO / ASN / Invoice Log", "Electronic transmission log."),
    S("19.3", "E-Commerce & Appointment Intake", "Website orders and appointment requests."),
    S("19.4", "Nightly Batch & Report Scheduler", "Scheduled batches and reports."),
    S("19.5", "Webhook & Integration Health", "Health of external integrations."),
  ]),
  M("20", "Custom Report & Sort Builder", "QRY", [
    S("20.1", "Sort-Include Specification", "Filter criteria for a custom report."),
    S("20.2", "Sort-Order Specification", "Grouping and subtotal order."),
    S("20.3", "Custom Report Column Layout", "Choose report columns."),
    S("20.4", "Saved Report Library", "Saved reports and one-key run."),
    S("20.5", "CSV / PDF / Terminal Export Queue", "Queued exports."),
  ]),
];

export const SIGN_OFF = S("90", "Sign off", "End the terminal session. The website session is not affected.", "SIGNOFF");

/** Every node by id, plus the parent chain used for F3/F12. */
const index = new Map<string, ErpNode>();
const parents = new Map<string, string | null>();
const byGo = new Map<string, ErpNode>();

function walk(nodes: ErpNode[], parent: string | null) {
  for (const node of nodes) {
    index.set(node.id, node);
    parents.set(node.id, parent);
    if (node.go) byGo.set(node.go.toUpperCase(), node);
    if (node.kind === "menu") walk(node.children, node.id);
  }
}

walk([...ERP_TREE, SIGN_OFF], null);
index.set("MAIN", { kind: "menu", id: "MAIN", title: "Store Operations Main Menu", go: "MAIN", children: ERP_TREE });

export const ERP_NODES = index;
export const ERP_GO = byGo;

export function erpNode(id: string | null | undefined): ErpNode | null {
  if (!id) return null;
  return index.get(id) ?? null;
}

export function parentOf(id: string): string | null {
  return parents.get(id) ?? null;
}

export function pathOf(id: string): string[] {
  const out: string[] = [];
  let current: string | null = id;
  while (current) {
    out.unshift(current);
    current = parents.get(current) ?? null;
  }
  return out;
}

/** Depth-first leaf ids, in menu order. Used by the guard tests. */
export function allScreenIds(): string[] {
  const out: string[] = [];
  for (const node of index.values()) {
    if (node.kind === "screen") out.push(node.id);
  }
  return out.sort(compareIds);
}

export function compareIds(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const l = Number.isFinite(left[i]) ? left[i] : 0;
    const r = Number.isFinite(right[i]) ? right[i] : 0;
    if (l !== r) return l - r;
  }
  return a.localeCompare(b);
}

export function sortedChildren(node: ErpMenuNode): ErpNode[] {
  return [...node.children].sort((a, b) => compareIds(a.id, b.id));
}

/**
 * Resolve what the operator typed: an option number relative to the current
 * menu, a dot path, or a GO name. Returns null when it is not navigation.
 */
export function resolveTarget(input: string, currentId: string): ErpNode | null {
  const raw = input.trim().toUpperCase();
  if (!raw) return null;

  if (raw.startsWith("GO ")) {
    const key = raw.slice(3).trim();
    if (key === "*") return index.get("MAIN") ?? null;
    const exact = byGo.get(key);
    if (exact) return exact;
    // Wildcard GO (GO INV*) is handled by the caller as a lookup list.
    return null;
  }

  if (raw === "MAIN") return index.get("MAIN") ?? null;
  if (ERP_NODES.has(raw)) return ERP_NODES.get(raw) ?? null;

  if (/^\d+(\.\d+)*$/.test(raw)) {
    const current = index.get(currentId);
    if (current?.kind === "menu") {
      const child = current.children.find((node) => node.id.split(".").pop() === raw);
      if (child) return child;
    }
  }

  return null;
}
