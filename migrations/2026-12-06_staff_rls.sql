-- Every console role is staff, not just admin and technician.
--
-- profiles_select allows a staff member to read the staff list, but is_staff()
-- only recognised 'admin' and 'technician'. A manager, executive, HR or
-- salesperson therefore read only their own row, so staff created from the
-- console (and the rest of the roster) were invisible to them.

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id::text = auth.uid()::text
      and p.role in ('admin', 'manager', 'executive', 'hr', 'salesperson', 'technician')
  );
$$;
