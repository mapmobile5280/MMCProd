-- Office staff (admin or manager) can start an internet call from the job
-- console. A missed call is a call event, not a message from the technician
-- driving the job, so give the office its own sender role. Backfill any
-- missed-call rows that were stored as the technician's.

alter table booking_messages
  drop constraint if exists booking_messages_sender_role_check;

alter table booking_messages
  add constraint booking_messages_sender_role_check
  check (sender_role in ('tech', 'customer', 'office'));

update booking_messages m
   set sender_role = 'office',
       sender_name = 'Office'
  from bookings b
 where m.booking_id = b.id
   and m.body = 'Missed internet call'
   and m.sender_role = 'tech'
   and m.sender_id is distinct from b.assigned_tech_id::text;
