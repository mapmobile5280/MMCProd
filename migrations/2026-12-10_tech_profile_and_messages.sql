-- Technician profile details the customer sees, and the message thread that runs
-- from the moment a crew member is assigned until they arrive on site.

alter table profiles add column if not exists tech_fun_fact text;

-- One personal line per technician. It is shown on the customer's tracking map,
-- so it must never be a system field.
update profiles
   set tech_fun_fact = 'Runs a weekend car meet in Denver and has wired audio into more than 400 vehicles.'
 where role = 'technician'
   and tech_fun_fact is null;

update profiles
   set tech_fun_fact = 'Builds custom subwoofer enclosures in his garage on weekends.'
 where full_name ilike '%marcus%'
   and (tech_fun_fact is null or tech_fun_fact like 'Runs a weekend car meet%');

create table if not exists booking_messages (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null,
  sender_role text not null check (sender_role in ('tech', 'customer')),
  sender_id text,
  sender_name text,
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists booking_messages_booking_idx
  on booking_messages (booking_id, created_at);

comment on table booking_messages is
  'In-app chat between a customer and their technician. Read-only once the technician arrives; the rows are the archive.';
