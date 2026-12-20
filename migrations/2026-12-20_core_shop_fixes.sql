-- Core shop fixes: accurate shipping weights and one Colorado retail delivery fee.
--
-- Product weights were never copied from the dealer catalog, so every item used
-- the 2.5 lb fallback at checkout. Copy the catalog weight by exact name first,
-- then by model prefix (for example "Sony XAV-AX4000 — ..."). Existing weights
-- are left alone. Products not in the catalog keep the fallback weight.
WITH candidates AS (
    SELECT
        p.id,
        (
            SELECT s.shipping_weight_lbs
              FROM public.sfd_denver_catalog s
             WHERE btrim(s.product_name) = btrim(p.name)
               AND s.shipping_weight_lbs > 0
             ORDER BY s.item_id
             LIMIT 1
        ) AS exact_weight,
        (
            SELECT min(s.shipping_weight_lbs)
              FROM public.sfd_denver_catalog s
             WHERE s.shipping_weight_lbs > 0
               AND left(
                     lower(btrim(s.product_name)),
                     length(lower(btrim(split_part(p.name, '—', 1)))) + 2
                   ) = lower(btrim(split_part(p.name, '—', 1))) || ' —'
        ) AS token_weight
      FROM public.products p
     WHERE p.active = true
       AND (p.weight_lbs IS NULL OR p.weight_lbs <= 0)
)
UPDATE public.products p
   SET weight_lbs = COALESCE(c.exact_weight, c.token_weight),
       updated_at = now()
  FROM candidates c
 WHERE p.id = c.id
   AND COALESCE(c.exact_weight, c.token_weight) IS NOT NULL;

-- The tax calculation adds Colorado's $0.31 retail delivery fee to tax_amount.
-- Clear the old copy on the shipping rows so the fee is charged once.
UPDATE public.shipping_rates
   SET co_retail_delivery_fee = 0,
       updated_at = now()
 WHERE COALESCE(co_retail_delivery_fee, 0) <> 0;
