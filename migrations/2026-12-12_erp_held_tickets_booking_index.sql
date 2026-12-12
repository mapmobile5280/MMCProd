-- One live ticket per online booking.
--
-- Two operators can click PULL BOOKING on the same booking at the same moment.
-- This partial unique index makes the second insert fail, so a booking can
-- never sit on two open counter tickets.

create unique index if not exists erp_held_tickets_booking_live_idx
  on public.erp_held_tickets (booking_id)
  where booking_id is not null
    and status in ('HELD', 'RECALLED');
