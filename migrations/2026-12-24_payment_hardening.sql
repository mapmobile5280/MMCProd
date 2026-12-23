-- Payment hardening: refund request tracking, store-credit balances, a unified
-- money ledger view, and webhook event records for the admin review screen.
-- Safe to re-run.

alter table public.booking_payments add column if not exists refund_request_id text;
alter table public.booking_payments add column if not exists provider_refund_id text;
alter table public.booking_payments add column if not exists credit_id uuid;

create unique index if not exists booking_payments_refund_request_id_key
  on public.booking_payments (refund_request_id)
  where refund_request_id is not null;

create unique index if not exists booking_payments_provider_refund_id_key
  on public.booking_payments (provider_refund_id)
  where provider_refund_id is not null;

create table if not exists public.store_credits (
  id                uuid primary key default gen_random_uuid(),
  promo_id          uuid,
  code              text not null,
  customer_id       uuid,
  email             text,
  original_amount   numeric(10,2) not null default 0,
  remaining_balance numeric(10,2) not null default 0,
  source            text not null default 'store_credit',
  status            text not null default 'active',
  expires_at        timestamptz,
  note              text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index if not exists store_credits_code_key
  on public.store_credits (code);
create unique index if not exists store_credits_promo_id_key
  on public.store_credits (promo_id)
  where promo_id is not null;
create index if not exists store_credits_customer_idx
  on public.store_credits (customer_id, status);

-- Existing one-use credit, gift-card and service-credit promo codes become
-- balance records so old codes keep working.
insert into public.store_credits
  (promo_id, code, customer_id, email, original_amount, remaining_balance, source, status, expires_at, note)
select
  p.id, p.code, p.customer_id, p.email, p.value, p.value, p.source,
  case when p.active and (p.ends_at is null or p.ends_at > now()) then 'active' else 'expired' end,
  p.ends_at, p.note
from public.promo_codes p
where p.source in ('store_credit', 'gift_card', 'service_credit')
  and not exists (select 1 from public.store_credits sc where sc.promo_id = p.id);

alter table public.store_credits enable row level security;

-- Every money movement in one view: website ledger rows, ERP invoices and ERP
-- returns. Tender is normalised to lower-case snake_case.
create or replace view public.money_ledger as
select
  'website'::text as source_system,
  bp.id::text as ledger_id,
  bp.booking_id::text as order_ref,
  bp.booking_id,
  b.customer_legal_name as customer_name,
  b.customer_email as customer_email,
  bp.amount,
  coalesce(nullif(lower(bp.payment_method), ''), 'unknown') as tender,
  coalesce(lower(bp.payment_type), 'payment') as entry_type,
  coalesce(lower(bp.status), 'succeeded') as status,
  bp.payment_intent_id as reference,
  bp.notes as description,
  bp.created_at
from public.booking_payments bp
left join public.bookings b on b.id = bp.booking_id
union all
select
  'erp_sales'::text,
  'erp_sale:' || s.id::text,
  s.invoice_number,
  null::uuid,
  s.customer_name,
  null::text,
  s.total,
  lower(replace(replace(coalesce(s.tender, 'other'), ' ', '_'), '-', '_')),
  'sale'::text,
  lower(coalesce(s.status, 'posted')),
  s.invoice_number,
  'ERP invoice ' || s.invoice_number,
  s.created_at
from public.erp_sales s
union all
select
  'erp_returns'::text,
  'erp_return:' || r.id::text,
  r.return_number,
  null::uuid,
  r.customer_name,
  null::text,
  -r.refund_total,
  lower(replace(replace(coalesce(r.refund_tender, r.refund_method, 'other'), ' ', '_'), '-', '_')),
  'refund'::text,
  lower(coalesce(r.status, 'posted')),
  r.return_number,
  'ERP return ' || r.return_number,
  r.created_at
from public.erp_returns r;

create table if not exists public.stripe_webhook_events (
  id          uuid primary key default gen_random_uuid(),
  event_id    text not null unique,
  event_type  text,
  status      text not null default 'ok',
  error       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.stripe_webhook_events enable row level security;
