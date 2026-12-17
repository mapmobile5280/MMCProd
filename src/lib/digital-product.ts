/**
 * Fixed id of the $1 digital test product. It is the only product allowed to
 * create a Stripe test-mode PaymentIntent on a production deployment whose
 * Stripe key is still a test key. Everything else stays blocked there.
 */
export const DIGITAL_TEST_PRODUCT_ID = "7d1a9c1e-0001-4d1a-8a1a-000000000001";
export const DIGITAL_TEST_PRODUCT_PRICE = 1;
