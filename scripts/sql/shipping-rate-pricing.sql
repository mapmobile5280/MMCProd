-- The fallback shipping quote is driven by this table, so the pricing it needs
-- has to live here instead of being baked into the API route.
--
--   base_fee                 flat charge per shipment
--   per_lb_rate              charge per pound of billable weight
--   residential_surcharge    added for residential addresses
--   co_retail_delivery_fee   Colorado retail delivery fee (state-mandated)
--
-- A null or zero column contributes nothing to a quote, so leaving one blank is
-- a valid way to waive that charge. Columns default to 0 so a newly inserted
-- row never quotes a price nobody entered. Safe to re-run.

alter table public.shipping_rates
  add column if not exists base_fee numeric(10, 2) default 0,
  add column if not exists per_lb_rate numeric(10, 2) default 0,
  add column if not exists residential_surcharge numeric(10, 2) default 0,
  add column if not exists co_retail_delivery_fee numeric(10, 2) default 0;
