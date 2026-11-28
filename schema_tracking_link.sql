-- Public, unguessable tracking link per job.
-- The token is what a customer receives by text/email, so it must not be derived
-- from the booking id and must be revocable: clearing it kills the link.
alter table bookings add column if not exists tracking_token text;
create unique index if not exists bookings_tracking_token_key on bookings (tracking_token) where tracking_token is not null;
