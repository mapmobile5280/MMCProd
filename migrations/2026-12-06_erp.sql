-- Retail ERP / WordStock operational model.
--
-- Additive only: nothing here alters profiles, auth, bookings or any existing
-- table. The ERP reads and writes through the server (service role), so RLS is
-- enabled with no anon policies: the browser never queries these tables
-- directly.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Terminal credentials (extension of an existing profile, never a copy of it)
-- ---------------------------------------------------------------------------
create table if not exists public.erp_user_credentials (
  id               uuid primary key default gen_random_uuid(),
  user_id          text not null unique references public.profiles(id) on delete cascade,
  employee_number  text not null unique check (employee_number ~ '^[0-9]{3,12}$'),
  pin_hash         text,
  commission_tier  numeric(6,2) not null default 0,
  store_code       text not null default 'DEN',
  erp_role         text not null default 'SALESPERSON'
                     check (erp_role in ('SALESPERSON','INSTALLER','INVENTORY_CLERK','BOOKKEEPER','MANAGER','ADMIN')),
  erp_active       boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Master data
-- ---------------------------------------------------------------------------
create table if not exists public.erp_vendors (
  code             text primary key,
  name             text not null,
  costing_method   text not null default 'CE' check (costing_method in ('CE','DE')),
  terms            text,
  rep_name         text,
  phone            text,
  price_file       text,
  stock_feed       text,
  last_polled_at   timestamptz,
  lead_time_days   integer not null default 7,
  fill_rate        numeric(5,2) not null default 0,
  on_hand          integer not null default 0,
  cyr_sales        numeric(12,2) not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists public.erp_product_codes (
  code               text primary key,
  description        text not null,
  taxable            boolean not null default true,
  tax_override_pct   numeric(6,3),
  auto_discount_pct  numeric(6,2) not null default 0,
  auto_markup_pct    numeric(6,2) not null default 0,
  cyr_sales          numeric(12,2) not null default 0,
  lyr_sales          numeric(12,2) not null default 0,
  two_yr_sales       numeric(12,2) not null default 0,
  on_hand            integer not null default 0,
  on_order           integer not null default 0,
  updated_at         timestamptz not null default now()
);

create table if not exists public.erp_sections (
  store_code       text not null,
  code             text not null,
  description      text not null,
  bin_location     text,
  tax_rate         numeric(6,3) not null default 8.310,
  last_sync_at     timestamptz,
  primary key (store_code, code)
);

create table if not exists public.erp_inventory (
  id                uuid primary key default gen_random_uuid(),
  vendor_code       text not null references public.erp_vendors(code),
  product_code      text not null unique,
  section_code      text,
  model_number      text,
  description       text not null,
  cost              numeric(12,2) not null default 0,
  retail_price      numeric(12,2) not null default 0,
  map_price         numeric(12,2) not null default 0,
  restock_sold_qty  integer not null default 0,
  stock_by_store    jsonb not null default '{"DEN":{"on_hand":0,"committed":0,"on_order":0},"LKW":{"on_hand":0,"committed":0,"on_order":0},"AUR":{"on_hand":0,"committed":0,"on_order":0},"WST":{"on_hand":0,"committed":0,"on_order":0}}'::jsonb,
  rolling_sales     jsonb not null default '{"cyr":0,"lyr":0,"two_yr":0}'::jsonb,
  on_hand           integer not null default 0,
  condition         text not null default 'NEW',
  bin_location      text,
  last_sold_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists public.erp_customers (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  phone          text,
  email          text,
  vehicle_ymm    text,
  notes          text,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Orders, sales and receiving
-- ---------------------------------------------------------------------------
create table if not exists public.erp_special_orders (
  id                uuid primary key default gen_random_uuid(),
  spec_number       text not null unique,
  status            text not null default 'OPEN',
  type              text not null default 'SPECIAL',
  origin            text not null default 'STORE' check (origin in ('STORE','PHONE','EMAIL','WEB')),
  customer_id       uuid references public.erp_customers(id) on delete set null,
  customer_name     text,
  customer_phone    text,
  product_code      text,
  vendor_code       text,
  qty               integer not null default 1,
  deposit_paid      numeric(12,2) not null default 0,
  balance_due       numeric(12,2) not null default 0,
  linked_po_number  text,
  store_code        text not null default 'DEN',
  employee_number   text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists public.erp_purchase_orders (
  id                uuid primary key default gen_random_uuid(),
  po_number         text not null unique,
  vendor_code       text not null,
  po_type           text not null default 'PO' check (po_type in ('PO','WO','NO','UO')),
  costing_method    text not null default 'CE' check (costing_method in ('CE','DE')),
  status            text not null default 'OPEN',
  transmit_status   text not null default 'PENDING',
  store_code        text not null default 'DEN',
  employee_number   text,
  product_code      text,
  qty               integer not null default 1,
  unit_cost         numeric(12,2) not null default 0,
  subtotal          numeric(12,2) not null default 0,
  total             numeric(12,2) not null default 0,
  eta               date,
  due_date          date,
  drop_ship         boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists public.erp_receiving_batches (
  id             uuid primary key default gen_random_uuid(),
  batch_number   text not null unique,
  po_number      text not null,
  vendor_code    text,
  store_code     text not null default 'DEN',
  product_code   text,
  qty_received   integer not null default 0,
  bin_location   text,
  received_by    text,
  variance       integer not null default 0,
  created_at     timestamptz not null default now()
);

create table if not exists public.erp_sales (
  id              uuid primary key default gen_random_uuid(),
  invoice_number  text not null unique,
  store_code      text not null default 'DEN',
  user_id         text references public.profiles(id) on delete set null,
  employee_number text,
  customer_name   text,
  customer_phone  text,
  vehicle_ymm     text,
  subtotal        numeric(12,2) not null default 0,
  tax             numeric(12,2) not null default 0,
  total           numeric(12,2) not null default 0,
  gross_profit    numeric(12,2) not null default 0,
  tender          text not null default 'CARD',
  status          text not null default 'POSTED',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.erp_sale_items (
  id               uuid primary key default gen_random_uuid(),
  sale_id          uuid references public.erp_sales(id) on delete cascade,
  invoice_number   text,
  product_code     text,
  section_code     text,
  description      text,
  qty              integer not null default 1,
  unit_price       numeric(12,2) not null default 0,
  line_total       numeric(12,2) not null default 0,
  cost             numeric(12,2) not null default 0,
  serial_number    text,
  warranty_months  integer not null default 0,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Labour, bays, warranty, AR and GL
-- ---------------------------------------------------------------------------
create table if not exists public.erp_time_logs (
  id               uuid primary key default gen_random_uuid(),
  user_id          text references public.profiles(id) on delete set null,
  employee_number  text not null,
  store_code       text not null default 'DEN',
  clock_in         timestamptz not null default now(),
  clock_out        timestamptz,
  break_minutes    integer not null default 0,
  hours            numeric(8,2),
  overtime_hours   numeric(8,2) not null default 0,
  created_at       timestamptz not null default now()
);

create table if not exists public.erp_work_orders (
  id                  uuid primary key default gen_random_uuid(),
  work_order_number   text not null unique,
  store_code          text not null default 'DEN',
  customer_id         uuid references public.erp_customers(id) on delete set null,
  customer_name       text,
  vehicle_ymm         text,
  bay                 text,
  technician          text,
  certification       text,
  status              text not null default 'SCHEDULED',
  labor_hours         numeric(8,2) not null default 0,
  labor_rate          numeric(10,2) not null default 0,
  estimated_total     numeric(12,2) not null default 0,
  billed_hours        numeric(8,2) not null default 0,
  flat_rate_bonus     numeric(12,2) not null default 0,
  turnaround_hours    numeric(8,2) not null default 0,
  parts_status        text,
  qc_status           text,
  customer_signature  text,
  check_in_notes      text,
  tech_notes          text,
  fabrication_notes   text,
  rework_reason       text,
  fleet_account       text,
  mobile_dispatch     text,
  scheduled_at        timestamptz not null default now(),
  completed_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.erp_warranty_claims (
  id             uuid primary key default gen_random_uuid(),
  claim_number   text not null unique,
  customer_name  text,
  serial_number  text,
  invoice_number text,
  product_code   text,
  vendor_code    text,
  diagnosis      text,
  status         text not null default 'INTAKE',
  loaner_serial  text,
  bin            text,
  rma_number     text,
  credit_amount  numeric(12,2) not null default 0,
  store_code     text not null default 'DEN',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.erp_fleet_accounts (
  id              uuid primary key default gen_random_uuid(),
  account_number  text not null unique,
  name            text not null,
  account_type    text not null default 'FLEET',
  terms           text,
  credit_limit    numeric(12,2) not null default 0,
  balance         numeric(12,2) not null default 0,
  current_bucket  numeric(12,2) not null default 0,
  credit_hold     boolean not null default false,
  discount_tier   text,
  po_required     boolean not null default false,
  vehicle_count   integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.erp_gl_entries (
  id            uuid primary key default gen_random_uuid(),
  entry_number  text not null,
  account_code  text not null,
  batch_type    text not null default 'MANUAL',
  memo          text,
  debit         numeric(12,2) not null default 0,
  credit        numeric(12,2) not null default 0,
  status        text not null default 'POSTED',
  store_code    text not null default 'DEN',
  posted_at     timestamptz not null default now(),
  created_at    timestamptz not null default now()
);

create table if not exists public.erp_audit_logs (
  id               uuid primary key default gen_random_uuid(),
  user_id          text references public.profiles(id) on delete set null,
  employee_number  text,
  store_code       text,
  action           text not null,
  screen           text,
  detail           text,
  created_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
create index if not exists erp_inventory_vendor_idx on public.erp_inventory (vendor_code);
create index if not exists erp_inventory_section_idx on public.erp_inventory (section_code);
create index if not exists erp_sales_store_created_idx on public.erp_sales (store_code, created_at desc);
create index if not exists erp_sales_employee_idx on public.erp_sales (employee_number);
create index if not exists erp_sale_items_invoice_idx on public.erp_sale_items (invoice_number);
create index if not exists erp_special_orders_store_idx on public.erp_special_orders (store_code, status);
create index if not exists erp_purchase_orders_store_idx on public.erp_purchase_orders (store_code, status);
create index if not exists erp_time_logs_employee_idx on public.erp_time_logs (employee_number, clock_in desc);
create index if not exists erp_work_orders_store_idx on public.erp_work_orders (store_code, scheduled_at);
create index if not exists erp_audit_logs_created_idx on public.erp_audit_logs (created_at desc);

-- ---------------------------------------------------------------------------
-- RLS: server-only tables. The service role bypasses these; the browser never
-- reads them directly, which keeps cost and margin out of the anon channel.
-- ---------------------------------------------------------------------------
alter table public.erp_user_credentials enable row level security;
alter table public.erp_vendors enable row level security;
alter table public.erp_product_codes enable row level security;
alter table public.erp_sections enable row level security;
alter table public.erp_inventory enable row level security;
alter table public.erp_customers enable row level security;
alter table public.erp_special_orders enable row level security;
alter table public.erp_purchase_orders enable row level security;
alter table public.erp_receiving_batches enable row level security;
alter table public.erp_sales enable row level security;
alter table public.erp_sale_items enable row level security;
alter table public.erp_time_logs enable row level security;
alter table public.erp_work_orders enable row level security;
alter table public.erp_warranty_claims enable row level security;
alter table public.erp_fleet_accounts enable row level security;
alter table public.erp_gl_entries enable row level security;
alter table public.erp_audit_logs enable row level security;
