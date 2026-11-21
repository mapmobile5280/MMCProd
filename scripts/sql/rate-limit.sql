-- Durable, cross-worker rate limiting.
--
-- The previous limiter kept counters in worker memory, so each isolate had its
-- own window and a recycled isolate started from zero. This table plus the
-- bump_rate_limit() function make the window shared and atomic.
--
-- The same statements live in schema_app.sql so a fresh database gets the
-- limiter from the normal migration; this file exists to apply just this part.
-- Keep the two in sync.

create table if not exists public.api_rate_limits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 0
);

create index if not exists api_rate_limits_window_idx
  on public.api_rate_limits (window_start);

-- Only the service role touches this table; RLS with no policies blocks anon
-- and authenticated access while the service key bypasses it.
alter table public.api_rate_limits enable row level security;

create or replace function public.bump_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns table (allowed boolean, remaining integer, retry_after integer)
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_now timestamptz := clock_timestamp();
  v_hits integer;
  v_start timestamptz;
begin
  insert into public.api_rate_limits as r (bucket, window_start, hits)
  values (p_bucket, v_now, 1)
  on conflict (bucket) do update
    set hits = case
          when r.window_start <= v_now - make_interval(secs => p_window_seconds) then 1
          else r.hits + 1
        end,
        window_start = case
          when r.window_start <= v_now - make_interval(secs => p_window_seconds) then v_now
          else r.window_start
        end
  returning r.hits, r.window_start into v_hits, v_start;

  -- Occasionally clear out buckets nobody has touched for a day.
  if random() < 0.02 then
    delete from public.api_rate_limits where window_start < v_now - interval '1 day';
  end if;

  return query
    select
      v_hits <= p_limit,
      greatest(p_limit - v_hits, 0),
      case
        when v_hits <= p_limit then 0
        else greatest(
          1,
          ceil(extract(epoch from (v_start + make_interval(secs => p_window_seconds) - v_now)))::integer
        )
      end;
end;
$fn$;

revoke all on function public.bump_rate_limit(text, integer, integer) from public;
revoke all on table public.api_rate_limits from anon, authenticated;
grant execute on function public.bump_rate_limit(text, integer, integer) to service_role;
grant all on table public.api_rate_limits to service_role;
