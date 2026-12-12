-- Screen 1.3 - Return / Exchange / Credit Memo.
--
-- A return is posted against one line of a posted invoice. It records how much
-- money goes back, how it goes back (the original tender or store credit) and
-- whether the part comes back on hand or is held out of stock because it is
-- defective.
--
-- status: POSTED  the return is complete and the audit log has the entry
--         VOID    reserved for a future reversal screen (1.7)
--
-- refund_method: ORIGINAL TENDER  the invoice tender is refunded as it was sold
--                STORE CREDIT     a one-use credit code is issued instead

create table if not exists public.erp_returns (
  id               uuid primary key default gen_random_uuid(),
  return_number    text not null unique,
  store_code       text not null default 'DEN',
  status           text not null default 'POSTED',
  invoice_number   text not null,
  customer_name    text,
  product_code     text,
  description      text,
  qty              integer not null default 1,
  unit_price       numeric(12,2) not null default 0,
  line_total       numeric(12,2) not null default 0,
  tax_refund       numeric(12,2) not null default 0,
  refund_total     numeric(12,2) not null default 0,
  refund_method    text not null default 'ORIGINAL TENDER',
  refund_tender    text,
  reason           text,
  restocked        boolean not null default true,
  credit_code      text,
  user_id          text references public.profiles(id) on delete set null,
  employee_number  text,
  approved_by      text,
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- The Stripe refund, when the invoice carries a card charge to refund to.
-- A counter invoice taken by hand has no payment intent, so the refund is
-- recorded here and the card money is returned in the Stripe dashboard.
alter table public.erp_returns add column if not exists stripe_refund_id text;
alter table public.erp_returns add column if not exists stripe_payment_intent_id text;

-- Invoices paid by card through Stripe can name the charge they came from, so a
-- return can send the money back to the same card.
alter table public.erp_sales add column if not exists stripe_payment_intent_id text;

create index if not exists erp_returns_store_idx
  on public.erp_returns (store_code, created_at desc);
create index if not exists erp_returns_invoice_idx
  on public.erp_returns (invoice_number, product_code);

-- Server-only table: the service role reads and writes it, the browser never
-- talks to it directly.
alter table public.erp_returns enable row level security;
