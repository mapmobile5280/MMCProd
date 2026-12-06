-- Seeds the shop's current shipping prices into shipping_rates. These are the
-- numbers the API route used to hardcode (15 base + 6.50 residential + 0.85/lb
-- + 0.28 Colorado retail delivery fee), so switching the quote to the table does
-- not re-price anything. Edit the row in the admin UI to change what customers
-- are charged — no deploy needed.
--
-- To make Denver Metro delivery free instead, set every column to 0 and leave
-- the Colorado fee at 0.28 if you still owe the state fee.

update public.shipping_rates
   set base_fee = 15.00,
       per_lb_rate = 0.85,
       residential_surcharge = 6.50,
       co_retail_delivery_fee = 0.28,
       updated_at = now()
 where name = 'Denver Metro Delivery'
   and coalesce(base_fee, 0) = 0
   and coalesce(per_lb_rate, 0) = 0
   and coalesce(residential_surcharge, 0) = 0
   and coalesce(co_retail_delivery_fee, 0) = 0;
