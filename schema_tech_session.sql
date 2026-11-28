-- Technician hub session revocation.
--
-- Hub sessions are signed, self-contained tokens, so they cannot be revoked by
-- deleting a row. Bumping this counter invalidates every token minted for that
-- profile, because the token carries the value it was issued with.

alter table public.profiles
  add column if not exists session_version integer not null default 0;

comment on column public.profiles.session_version is
  'Bump to revoke every outstanding technician hub session for this profile.';
