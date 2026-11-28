-- Live technician location for customer tracking.
--
-- One row per technician: the newest GPS fix replaces the previous one, so the
-- table holds one point per active tech rather than a growing trail. The
-- customer view always reads the single current position and its age, which is
-- what the ride-hailing pattern calls "last known fix + age".
--
-- Idempotent: safe to re-run.

-- profiles.id is text (it holds the auth uuid as text), while bookings.assigned_tech_id
-- is uuid, so the key column follows profiles to keep the foreign key valid.
create table if not exists public.tech_locations (
  tech_id     text primary key references public.profiles(id) on delete cascade,
  booking_id  uuid references public.bookings(id) on delete set null,
  latitude    double precision not null check (latitude between -90 and 90),
  longitude   double precision not null check (longitude between -180 and 180),
  heading     double precision,
  speed_mps   double precision,
  accuracy_m  double precision,
  updated_at  timestamptz not null default now()
);

create index if not exists tech_locations_updated_at_idx
  on public.tech_locations (updated_at desc);

create index if not exists tech_locations_booking_idx
  on public.tech_locations (booking_id);

alter table public.tech_locations enable row level security;

-- Deliberately no policies: writes come from the technician location route and
-- reads from the tracking route, both of which use the service role and check
-- ownership themselves. Nothing client-side can read another tech's position.

comment on table public.tech_locations is
  'Latest GPS fix per technician, written by /api/tech/location and read by /api/bookings/[id]/tracking.';
