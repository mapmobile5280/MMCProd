#!/usr/bin/env node
/**
 * Idempotent ERP seed.
 *
 *   node scripts/seed-erp.mjs
 *
 * Reads DATABASE_URL from .env.local (or the process environment), upserts
 * master data and links ERP credentials to the existing staff profiles. It never
 * touches profiles, auth users or any existing table, and re-running it is safe.
 */
import { readFileSync } from "node:fs";
import { scryptSync, randomBytes } from "node:crypto";
import pg from "pg";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.includes("=") && !line.trim().startsWith("#"))
    .map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^['"]|['"]$/g, "")];
    })
);

const connectionString = process.env.DATABASE_URL || env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const pinHash = (pin) => {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(pin, salt, 32).toString("hex")}`;
};

const stores = ["DEN", "LKW", "AUR", "WST"];
const stock = (den, lkw = den, aur = den, wst = den) =>
  JSON.stringify(
    Object.fromEntries(
      stores.map((store) => [store, { on_hand: { DEN: den, LKW: lkw, AUR: aur, WST: wst }[store], committed: 0, on_order: 0 }])
    )
  );

const vendors = [
  ["KEN", "Kenwood USA", "CE", "Net 30", "Dana Whitfield", "303-555-0110", "KEN_2026.csv", "SFTP", 5, 96.4],
  ["APL", "Alpine Electronics", "CE", "Net 30", "Marcus Lee", "303-555-0142", "APL_2026.csv", "SFTP", 7, 94.1],
  ["PIO", "Pioneer Electronics", "DE", "Net 45", "Sofia Ramirez", "303-555-0177", "PIO_2026.csv", "API", 6, 91.8],
  ["KCK", "Kicker Performance Audio", "DE", "Net 30", "Trent Holloway", "303-555-0193", "KCK_2026.csv", "FTP", 4, 97.2],
];

const productCodes = [
  ["AMPS", "Amplifiers", true, null, 0, 0, 182400, 171200, 158900],
  ["HU", "Head Units", true, null, 0, 0, 264800, 249100, 233400],
  ["SPK", "Speakers", true, null, 0, 0, 148200, 139400, 128700],
  ["SUB", "Subwoofers & Enclosures", true, null, 0, 0, 197600, 186300, 171500],
  ["SEC", "Security & Remote Start", true, null, 0, 0, 221900, 209800, 196400],
  ["CAM", "Cameras & Dashcams", true, null, 0, 0, 96400, 88400, 79100],
  ["INST", "Installation Labour", false, 0, 0, 0, 341200, 318900, 301700],
  ["ACC", "Accessories & Harnesses", true, null, 2.5, 0, 84200, 79800, 74200],
];

const sections = [
  ["AMPS", "Amplifiers", "A-01"],
  ["HU", "Head Units", "A-02"],
  ["SPK", "Speakers", "B-01"],
  ["SUB", "Subwoofers", "B-02"],
  ["SEC", "Security", "C-01"],
  ["CAM", "Cameras", "C-02"],
  ["INST", "Install Labour", "LAB"],
  ["ACC", "Accessories", "D-01"],
];

const inventory = [
  ["KEN", "KAC-9106D", "AMPS", "KAC9106D", "Kenwood 1600W Class D Mono Amplifier", 214.5, 399.99, 349.99, 12, 9, 6, 5, 34200],
  ["KEN", "KAC-5206", "AMPS", "KAC5206", "Kenwood 600W 4-Channel Amplifier", 128.4, 249.99, 219.99, 18, 14, 11, 8, 28800],
  ["KEN", "DDX-9707S", "HU", "DDX9707S", 'Kenwood 6.95" Multimedia Receiver with CarPlay', 386.2, 699.99, 649.99, 9, 7, 4, 3, 61200],
  ["KEN", "Excelon-XR600-1", "AMPS", "XR6001", "Kenwood Excelon Reference Mono Amplifier", 298.7, 549.99, 499.99, 6, 5, 3, 2, 22400],
  ["APL", "iLX-W670", "HU", "ILXW670", 'Alpine 7" Digital Multimedia Receiver', 342.1, 649.99, 599.99, 8, 6, 5, 4, 48600],
  ["APL", "S-S65C", "SPK", "SS65C", 'Alpine 6.5" Component Speaker System', 96.4, 199.99, 179.99, 22, 18, 15, 12, 31200],
  ["APL", "R-A75M", "AMPS", "RA75M", "Alpine R-Series 750W Mono Amplifier", 268.9, 499.99, 449.99, 7, 6, 4, 3, 19800],
  ["APL", "HCE-C1100", "CAM", "HCEC1100", "Alpine Rear View Camera", 58.3, 129.99, 109.99, 26, 21, 17, 13, 14400],
  ["PIO", "DMH-WT7600NEX", "HU", "DMHWT7600", 'Pioneer 6.8" Wireless CarPlay Receiver', 410.8, 749.99, 699.99, 6, 5, 3, 2, 52800],
  ["PIO", "TS-A652F", "SPK", "TSA652F", 'Pioneer 6.5" 3-Way Speakers', 42.7, 89.99, 79.99, 34, 28, 24, 19, 24600],
  ["PIO", "GM-DX871", "AMPS", "GMDX871", "Pioneer 1600W Mono Amplifier", 196.6, 379.99, 329.99, 11, 9, 7, 5, 17600],
  ["PIO", "AVH-241EX", "HU", "AVH241EX", 'Pioneer 6.2" Touchscreen DVD Receiver', 188.4, 349.99, 299.99, 10, 8, 6, 4, 16200],
  ["KCK", "CXA18001", "AMPS", "CXA18001", "Kicker 1800W Mono Amplifier", 219.3, 419.99, 369.99, 9, 7, 5, 4, 20400],
  ["KCK", "42CWQ102", "SUB", "42CWQ102", 'Kicker 10" CompQ Subwoofer', 148.9, 299.99, 269.99, 14, 11, 9, 7, 22800],
  ["KCK", "46CSS654", "SPK", "46CSS654", 'Kicker 6.5" Component Speakers', 78.2, 159.99, 139.99, 20, 16, 13, 10, 18200],
  ["KCK", "48CWR124", "SUB", "48CWR124", 'Kicker 12" CompR Subwoofer', 112.5, 229.99, 199.99, 16, 13, 10, 8, 25600],
  ["KCK", "41DSC44", "SPK", "41DSC44", 'Kicker 4" Coaxial Speakers', 34.8, 74.99, 64.99, 28, 23, 19, 15, 12400],
  ["KEN", "Viper-5706V", "SEC", "5706V", "Viper 2-Way Remote Start & Security", 189.4, 399.99, 349.99, 12, 10, 8, 6, 36400],
  ["APL", "Compustar-CMX", "SEC", "CMX", "Compustar 2-Way Remote Start", 164.2, 349.99, 299.99, 10, 8, 6, 5, 29800],
  ["PIO", "iDatalink-Maestro", "ACC", "MAESTRO", "iDatalink Maestro RR Interface", 62.4, 129.99, 109.99, 24, 20, 16, 12, 21600],
  ["APL", "Thinkware-U1000", "CAM", "U1000", "Thinkware 4K Dashcam with Cloud", 214.6, 429.99, 379.99, 8, 6, 5, 4, 18600],
  ["KCK", "Metra-70-1761", "ACC", "701761", "Metra ISO Harness Adapter", 12.8, 29.99, 24.99, 48, 40, 34, 27, 9800],
  ["KCK", "AMP-Wiring-Kit", "ACC", "AMPKIT4", "4-Gauge Amplifier Wiring Kit", 28.4, 64.99, 54.99, 32, 27, 22, 18, 14200],
  ["KEN", "LAB-STD", "INST", "LABSTD", "Standard Installation Labour (per hour)", 0, 129.99, 129.99, 0, 0, 0, 0, 341200],
];

const customers = [
  ["Marcus Delgado", "303-555-0101", "marcus.delgado@example.com", "2022 Ford F-150"],
  ["Priya Raman", "303-555-0102", "priya.raman@example.com", "2021 Subaru Outback"],
  ["Dylan Brooks", "303-555-0103", "dylan.brooks@example.com", "2019 Chevrolet Silverado"],
  ["Alicia Torres", "303-555-0104", "alicia.torres@example.com", "2023 Toyota Tacoma"],
  ["Nate Whitaker", "303-555-0105", "nate.whitaker@example.com", "2020 Jeep Wrangler"],
];

const fleetAccounts = [
  ["FL-1001", "Denver Public Works", "FLEET", "Net 30", 50000, 12480.5, 8420.0, false, "TIER2", true, 42],
  ["FL-1002", "Mile High Plumbing", "COMMERCIAL", "Net 45", 25000, 6310.2, 4210.2, false, "TIER1", true, 18],
  ["DL-2001", "Groove Auto Group", "DEALERSHIP", "Net 60", 90000, 28410.9, 19200.0, false, "TIER3", true, 130],
];

async function main() {
  const client = new pg.Client({ connectionString, ssl: { rejectUnauthorized: false } });
  await client.connect();

  try {
    await client.query("begin");

    for (const [code, name, costing, terms, rep, phone, priceFile, feed, lead, fill] of vendors) {
      await client.query(
        `insert into public.erp_vendors (code, name, costing_method, terms, rep_name, phone, price_file, stock_feed, last_polled_at, lead_time_days, fill_rate)
         values ($1,$2,$3,$4,$5,$6,$7,$8, now() - interval '2 hours', $9, $10)
         on conflict (code) do update set name = excluded.name, costing_method = excluded.costing_method, terms = excluded.terms`,
        [code, name, costing, terms, rep, phone, priceFile, feed, lead, fill]
      );
    }

    for (const [code, description, taxable, override, discount, markup, cyr, lyr, two] of productCodes) {
      await client.query(
        `insert into public.erp_product_codes (code, description, taxable, tax_override_pct, auto_discount_pct, auto_markup_pct, cyr_sales, lyr_sales, two_yr_sales)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         on conflict (code) do update set description = excluded.description`,
        [code, description, taxable, override, discount, markup, cyr, lyr, two]
      );
    }

    for (const store of stores) {
      for (const [code, description, bin] of sections) {
        await client.query(
          `insert into public.erp_sections (store_code, code, description, bin_location, tax_rate, last_sync_at)
           values ($1,$2,$3,$4, 8.310, now() - interval '15 minutes')
           on conflict (store_code, code) do update set description = excluded.description`,
          [store, code, description, bin]
        );
      }
    }

    for (const [vendor, sku, section, model, description, cost, retail, map, den, lkw, aur, wst, cyr] of inventory) {
      const onHand = den + lkw + aur + wst;
      await client.query(
        `insert into public.erp_inventory
           (vendor_code, product_code, section_code, model_number, description, cost, retail_price, map_price,
            restock_sold_qty, stock_by_store, rolling_sales, on_hand, bin_location, last_sold_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now() - interval '3 days')
         on conflict (product_code) do update set
           description = excluded.description, cost = excluded.cost, retail_price = excluded.retail_price,
           map_price = excluded.map_price, stock_by_store = excluded.stock_by_store, on_hand = excluded.on_hand`,
        [
          vendor, sku, section, model, description, cost, retail, map,
          Math.round(cyr / Math.max(1, retail) / 26), stock(den, lkw, aur, wst),
          JSON.stringify({ cyr, lyr: Math.round(cyr * 0.92), two_yr: Math.round(cyr * 0.84) }),
          onHand, `${section}-${String(den + 1).padStart(2, "0")}`,
        ]
      );
    }

    for (const [name, phone, email, vehicle] of customers) {
      await client.query(
        `insert into public.erp_customers (name, phone, email, vehicle_ymm)
         select $1,$2,$3,$4 where not exists (select 1 from public.erp_customers where phone = $2)`,
        [name, phone, email, vehicle]
      );
    }

    for (const [account, name, type, terms, limit, balance, current, hold, tier, poRequired, vehicles] of fleetAccounts) {
      await client.query(
        `insert into public.erp_fleet_accounts (account_number, name, account_type, terms, credit_limit, balance, current_bucket, credit_hold, discount_tier, po_required, vehicle_count)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         on conflict (account_number) do update set name = excluded.name, balance = excluded.balance`,
        [account, name, type, terms, limit, balance, current, hold, tier, poRequired, vehicles]
      );
    }

    // Bay board and work orders for today
    const workOrders = [
      ["WO-1001", "2022 Ford F-150", "1", "R. Alvarez", "MECP Advanced", "IN_PROGRESS", 4.5, 129.99, 1184.66, "PULLED"],
      ["WO-1002", "2021 Subaru Outback", "2", "T. Nguyen", "MECP Basic", "QC", 3.0, 129.99, 739.96, "PULLED"],
      ["WO-1003", "2023 Toyota Tacoma", "3", "J. Carter", "MECP Advanced", "SCHEDULED", 2.5, 129.99, 574.98, "PENDING"],
      ["WO-1004", "2020 Jeep Wrangler", "4", "R. Alvarez", "MECP Advanced", "IN_PROGRESS", 6.0, 129.99, 1629.93, "PULLED"],
      ["WO-1005", "2019 Chevrolet Silverado", "5", "T. Nguyen", "MECP Basic", "ON_HOLD", 1.5, 129.99, 389.98, "BACKORDER"],
    ];
    for (const [number, vehicle, bay, tech, cert, status, hours, rate, total, parts] of workOrders) {
      await client.query(
        `insert into public.erp_work_orders
           (work_order_number, store_code, customer_name, vehicle_ymm, bay, technician, certification, status,
            labor_hours, labor_rate, estimated_total, parts_status, scheduled_at, tech_notes)
         values ($1,'DEN',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, date_trunc('day', now()) + interval '9 hours', $12)
         on conflict (work_order_number) do update set status = excluded.status, bay = excluded.bay`,
        [number, `Customer ${number.slice(-1)}`, vehicle, bay, tech, cert, status, hours, rate, total, parts,
         parts === "PULLED" ? "Harness adapted, dash kit trimmed." : null]
      );
    }

    // A few today's invoices so the dashboard and Z-report have live numbers
    const { rows: profileRows } = await client.query(
      `select id, role from public.profiles where role in ('admin','developer','operations','supervisor','manager','salesperson','technician') order by created_at limit 6`
    );
    const adminProfile = profileRows[0];

    if (adminProfile) {
      const invoices = [
        ["SEED-1001", "Marcus Delgado", 699.99, 58.17, 758.16, 313.79, 386.2, "CARD"],
        ["SEED-1002", "Priya Raman", 199.99, 16.62, 216.61, 103.59, 96.4, "CASH"],
        ["SEED-1003", "Dylan Brooks", 549.99, 45.7, 595.69, 251.29, 298.7, "FINANCING"],
      ];
      for (const [invoice, customer, subtotal, tax, total, gp, cost, tender] of invoices) {
        const { rowCount } = await client.query(
          `insert into public.erp_sales (invoice_number, store_code, user_id, employee_number, customer_name, subtotal, tax, total, gross_profit, tender, status)
           values ($1,'DEN',$2,'1042',$3,$4,$5,$6,$7,$8,'POSTED')
           on conflict (invoice_number) do nothing`,
          [invoice, adminProfile.id, customer, subtotal, tax, total, gp, tender]
        );
        if (rowCount) {
          await client.query(
            `insert into public.erp_sale_items (sale_id, invoice_number, product_code, section_code, description, qty, unit_price, line_total, cost)
             select s.id, $1, i.product_code, i.section_code, i.description, 1, $2, $3, $4
             from public.erp_sales s join public.erp_inventory i on i.product_code = 'KAC-9106D'
             where s.invoice_number = $1`,
            [invoice, subtotal, subtotal, cost]
          );
        }
      }
    }

    // Link ERP credentials to existing staff. Employee numbers are stable and the
    // seed never overwrites a credential somebody already set up.
    const map = [
      ["admin", "1042", "ADMIN", 2.5],
      ["developer", "1042", "ADMIN", 2.5],
      ["manager", "1043", "MANAGER", 1.5],
      ["operations", "1044", "ADMIN", 0],
      ["supervisor", "1044", "MANAGER", 0],
      ["salesperson", "1045", "SALESPERSON", 1.0],
      ["technician", "1046", "INSTALLER", 0],
    ];
    for (const [profileRole, employeeNumber, erpRole, tier] of map) {
      const { rows } = await client.query(
        `select id from public.profiles where role = $1 and staff_removed_at is null order by created_at limit 1`,
        [profileRole]
      );
      if (!rows.length) continue;
      await client.query(
        `insert into public.erp_user_credentials (user_id, employee_number, pin_hash, commission_tier, store_code, erp_role)
         values ($1,$2,$3,$4,'DEN',$5)
         on conflict (user_id) do nothing`,
        [rows[0].id, employeeNumber, pinHash("1234"), tier, erpRole]
      );
    }

    await client.query(
      `insert into public.erp_audit_logs (user_id, employee_number, store_code, action, screen, detail)
       values ($1,'1042','DEN','SEED','15.8','ERP seed applied')`,
      [adminProfile?.id ?? null]
    );

    await client.query("commit");
    console.log("ERP seed complete.");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("ERP seed failed:", error.message);
  process.exit(1);
});
