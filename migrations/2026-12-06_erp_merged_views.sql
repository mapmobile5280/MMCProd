-- Merge the live website data into the ERP display files.
--
-- The ERP tables hold store-operations records (seeded stock, work orders,
-- invoices). The website already owns the real catalog, bookings and customer
-- profiles, so the ERP screens read these union views instead of copying rows:
--   erp_catalog_view  = erp_inventory + products
--   erp_install_view  = erp_work_orders + bookings
--   erp_customer_view = erp_customers + customer profiles + booking contacts
--   erp_sales_view    = erp_sales + paid bookings
-- Views are read through the service role only; nothing is exposed to anon.

create or replace view public.erp_catalog_view as
select
  i.id,
  i.product_code,
  i.vendor_code,
  i.section_code,
  i.model_number,
  i.description,
  i.cost,
  i.retail_price,
  i.map_price,
  i.restock_sold_qty,
  i.stock_by_store,
  i.rolling_sales,
  i.on_hand,
  i.condition,
  i.bin_location,
  i.last_sold_at,
  i.created_at,
  'ERP'::text as source
from public.erp_inventory i
union all
select
  p.id,
  'SITE-' || p.id::text,
  'SITE'::text,
  upper(coalesce(nullif(p.category, ''), 'CATALOG')) as section_code,
  null::text as model_number,
  p.name as description,
  0::numeric as cost,
  p.price as retail_price,
  p.price as map_price,
  0 as restock_sold_qty,
  jsonb_build_object('DEN', jsonb_build_object('on_hand', coalesce(p.stock_quantity, 0))) as stock_by_store,
  '{"cyr": 0, "lyr": 0, "two_yr": 0}'::jsonb as rolling_sales,
  coalesce(p.stock_quantity, 0) as on_hand,
  case when coalesce(p.active, true) then 'NEW' else 'INACTIVE' end as condition,
  null::text as bin_location,
  null::timestamptz as last_sold_at,
  p.created_at,
  'SITE'::text as source
from public.products p
-- One row per item: a site product whose model number already exists in the
-- store item master (or whose name is identical) is the same product and is
-- represented by the ERP row, which carries cost, stock and bin data.
where not exists (
  select 1
  from public.erp_inventory i
  where length(regexp_replace(lower(i.model_number), '[^a-z0-9]', '', 'g')) >= 4
    and regexp_replace(lower(p.name), '[^a-z0-9]', '', 'g')
        like '%' || regexp_replace(lower(i.model_number), '[^a-z0-9]', '', 'g') || '%'
)
  and not exists (
    select 1
    from public.erp_inventory i2
    where lower(trim(i2.description)) = lower(trim(p.name))
  );

create or replace view public.erp_install_view as
select
  w.id,
  w.work_order_number,
  w.store_code,
  w.customer_name,
  w.vehicle_ymm,
  w.bay,
  w.technician,
  w.certification,
  w.status,
  w.labor_hours,
  w.labor_rate,
  w.estimated_total,
  w.billed_hours,
  w.flat_rate_bonus,
  w.turnaround_hours,
  w.parts_status,
  w.qc_status,
  w.customer_signature,
  w.check_in_notes,
  w.tech_notes,
  w.fabrication_notes,
  w.rework_reason,
  w.fleet_account,
  w.mobile_dispatch,
  w.scheduled_at,
  w.completed_at,
  w.created_at,
  'ERP'::text as source
from public.erp_work_orders w
union all
select
  b.id,
  'BKG-' || left(replace(b.id::text, '-', ''), 10) as work_order_number,
  'DEN'::text as store_code,
  coalesce(nullif(b.customer_legal_name, ''), nullif(b.customer_preferred_name, ''), 'Customer') as customer_name,
  nullif(trim(concat_ws(' ', b.vehicle_year, b.vehicle_make, b.vehicle_model)), '') as vehicle_ymm,
  null::text as bay,
  p.full_name as technician,
  null::text as certification,
  case lower(coalesce(b.status, ''))
    when 'completed' then 'COMPLETE'
    when 'in_progress' then 'IN_PROGRESS'
    when 'cancelled' then 'CANCELLED'
    when 'confirmed' then 'SCHEDULED'
    when 'pending' then 'SCHEDULED'
    else upper(coalesce(b.status, 'SCHEDULED'))
  end as status,
  0::numeric as labor_hours,
  0::numeric as labor_rate,
  coalesce(b.total_amount, 0) as estimated_total,
  0::numeric as billed_hours,
  0::numeric as flat_rate_bonus,
  null::numeric as turnaround_hours,
  null::text as parts_status,
  null::text as qc_status,
  null::text as customer_signature,
  nullif(trim(concat_ws(' - ', b.service_address, b.technician_notes)), '') as check_in_notes,
  null::text as tech_notes,
  null::text as fabrication_notes,
  null::text as rework_reason,
  null::text as fleet_account,
  case when lower(coalesce(b.install_type, '')) = 'mobile' then 'MOBILE' else null end as mobile_dispatch,
  coalesce(b.booking_date, b.start_time, b.created_at) as scheduled_at,
  b.completion_time as completed_at,
  b.created_at,
  'SITE'::text as source
from public.bookings b
left join public.profiles p on p.id = b.assigned_tech_id::text;

create or replace view public.erp_customer_view as
select
  c.id,
  c.name,
  c.phone,
  c.email,
  c.vehicle_ymm,
  c.notes,
  c.created_at,
  'ERP'::text as source
from public.erp_customers c
union all
select
  md5(p.id)::uuid as id,
  coalesce(nullif(p.full_name, ''), trim(concat_ws(' ', p.first_name, p.last_name)), p.email, 'Customer') as name,
  p.phone_number as phone,
  p.email,
  null::text as vehicle_ymm,
  null::text as notes,
  p.created_at,
  'SITE'::text as source
from public.profiles p
where lower(coalesce(p.role, '')) not in ('admin', 'manager', 'executive', 'hr', 'salesperson', 'technician')
union all
select
  md5(lower(b.customer_email))::uuid as id,
  max(b.customer_legal_name) as name,
  max(b.customer_number) as phone,
  lower(b.customer_email) as email,
  max(nullif(trim(concat_ws(' ', b.vehicle_year, b.vehicle_make, b.vehicle_model)), '')) as vehicle_ymm,
  null::text as notes,
  min(b.created_at) as created_at,
  'BOOKING'::text as source
from public.bookings b
where nullif(b.customer_email, '') is not null
  and not exists (
    select 1 from public.profiles p where lower(p.email) = lower(b.customer_email)
  )
group by lower(b.customer_email);

create or replace view public.erp_sales_view as
select
  s.id,
  s.invoice_number,
  s.store_code,
  s.user_id,
  s.employee_number,
  s.customer_name,
  s.customer_phone,
  s.vehicle_ymm,
  s.subtotal,
  s.tax,
  s.total,
  s.gross_profit,
  s.tender,
  s.status,
  s.created_at,
  s.updated_at,
  'ERP'::text as source
from public.erp_sales s
union all
select
  b.id,
  'BKG-' || left(replace(b.id::text, '-', ''), 10) as invoice_number,
  'DEN'::text as store_code,
  b.user_id::text as user_id,
  null::text as employee_number,
  coalesce(nullif(b.customer_legal_name, ''), 'Customer') as customer_name,
  b.customer_number as customer_phone,
  nullif(trim(concat_ws(' ', b.vehicle_year, b.vehicle_make, b.vehicle_model)), '') as vehicle_ymm,
  greatest(coalesce(b.total_amount, 0) - coalesce(b.tax_amount, 0), 0) as subtotal,
  coalesce(b.tax_amount, 0) as tax,
  coalesce(b.paid_amount, b.total_amount, 0) as total,
  0::numeric as gross_profit,
  upper(coalesce(b.payment_method, 'CARD')) as tender,
  case
    when lower(coalesce(b.payment_status, '')) in ('paid', 'succeeded', 'complete') then 'POSTED'
    else upper(coalesce(b.payment_status, 'OPEN'))
  end as status,
  coalesce(b.booking_date, b.created_at) as created_at,
  b.updated_at,
  'SITE'::text as source
from public.bookings b
where coalesce(b.paid_amount, 0) > 0
   or lower(coalesce(b.payment_status, '')) in ('paid', 'succeeded', 'complete');

grant select on public.erp_catalog_view, public.erp_install_view, public.erp_customer_view, public.erp_sales_view to service_role;
