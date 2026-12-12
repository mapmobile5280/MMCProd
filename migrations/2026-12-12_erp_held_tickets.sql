-- Screen 1.2 - Recall / Hold Open Ticket.
--
-- A held ticket is a counter sale that was parked before payment. It keeps the
-- customer, the vehicle, the lines and the money so any operator at the store
-- can pull it back and finish it. Parts on a held ticket are reserved
-- (stock_by_store.committed) so they cannot be sold twice.
--
-- status: HELD      waiting in the queue
--         RECALLED  locked to one operator at the counter
--         CONVERTED posted as an invoice (invoice_number is set)
--         VOID      cancelled, reservation released
--         EXPIRED   cleared by ageing

create table if not exists public.erp_held_tickets (
  id               uuid primary key default gen_random_uuid(),
  hold_number      text not null unique,
  store_code       text not null default 'DEN',
  status           text not null default 'HELD',
  user_id          text references public.profiles(id) on delete set null,
  employee_number  text,
  customer_name    text,
  customer_phone   text,
  vehicle_ymm      text,
  booking_id       uuid,
  booking_ref      text,
  items            jsonb not null default '[]'::jsonb,
  subtotal         numeric(12,2) not null default 0,
  tax              numeric(12,2) not null default 0,
  total            numeric(12,2) not null default 0,
  note             text,
  recalled_by      text,
  recalled_at      timestamptz,
  invoice_number   text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists erp_held_tickets_store_idx
  on public.erp_held_tickets (store_code, status, created_at desc);
create index if not exists erp_held_tickets_booking_idx
  on public.erp_held_tickets (booking_id);

-- Server-only table: the service role reads and writes it, the browser never
-- talks to it directly.
alter table public.erp_held_tickets enable row level security;
