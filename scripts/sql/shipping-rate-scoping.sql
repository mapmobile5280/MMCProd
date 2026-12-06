-- A rate row may only price the addresses it covers.
--
--   states        state codes the row applies to (null/empty = any state)
--   zip_prefixes  ZIP prefixes the row applies to (null/empty = any ZIP)
--   is_default    the nationwide fallback row
--   priority      tie-break between two equally specific rows (higher wins)
--
-- The most specific match wins: a ZIP-prefix match beats a state-only match,
-- which beats a nationwide default. Safe to re-run.

alter table public.shipping_rates
  add column if not exists states text[],
  add column if not exists zip_prefixes text[],
  add column if not exists is_default boolean not null default false,
  add column if not exists priority integer not null default 0;

-- Denver Metro Delivery covers the Colorado Front Range, not the whole country.
update public.shipping_rates
   set states = array['CO'],
       zip_prefixes = array['800', '801', '802', '803', '804'],
       is_default = false,
       priority = 10,
       updated_at = now()
 where name = 'Denver Metro Delivery';

-- Outside that footprint the shop still ships, so it needs a nationwide row.
-- Same numbers as before, so nothing is re-priced — only the name a customer
-- sees at checkout changes.
insert into public.shipping_rates
  (name, amount, active, base_fee, per_lb_rate, residential_surcharge, co_retail_delivery_fee, states, zip_prefixes, is_default, priority)
select 'Standard Shipping', 0, true, 15.00, 0.85, 6.50, 0.28, null, null, true, 0
 where not exists (select 1 from public.shipping_rates where name = 'Standard Shipping');

-- Guard against two defaults quoting the same address.
update public.shipping_rates
   set is_default = false
 where is_default = true
   and name <> 'Standard Shipping';
