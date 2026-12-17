-- Add a digital product flag and one live $1 digital test product.
--
-- The product is used to test a real Stripe test-mode PaymentIntent on the
-- production site. It needs no shipping address, no shipping fee and no
-- installation. Safe to run more than once.

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS is_digital boolean NOT NULL DEFAULT false;

INSERT INTO public.products (
    id, name, description, price, category, sub_category, brand,
    image_url, weight_lbs, active, stock_quantity, is_digital
) VALUES (
    '7d1a9c1e-0001-4d1a-8a1a-000000000001',
    'Digital Test Product',
    'Digital test product for a $1 Stripe payment. No shipping and no installation.',
    1.00,
    'Digital',
    'DIGITAL',
    'MAPmobile',
    NULL,
    0,
    true,
    9999,
    true
)
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    price = EXCLUDED.price,
    category = EXCLUDED.category,
    sub_category = EXCLUDED.sub_category,
    brand = EXCLUDED.brand,
    weight_lbs = EXCLUDED.weight_lbs,
    active = true,
    is_digital = true;
