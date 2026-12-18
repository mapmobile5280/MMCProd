import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { calculateOrderTax, type TaxAddress, type TaxLine } from "@/lib/stripe-tax";
import { guardPaymentRequest } from "@/lib/payment-guard";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

type CartLineInput = {
  id: string;
  quantity?: number;
  isService?: boolean;
};

const round2 = (value: number) => Math.round(value * 100) / 100;

export async function POST(request: NextRequest) {
  // Every call reaches Stripe Tax, so it is throttled like the other payment
  // endpoints instead of being a free proxy.
  const blocked = await guardPaymentRequest(request, { bucket: "tax-calculate", limit: 40 });
  if (blocked) return blocked;

  try {
    const body = (await request.json()) as {
      cartItems?: CartLineInput[];
      shippingFee?: number;
      address?: TaxAddress | null;
    };

    const cartItems = Array.isArray(body.cartItems) ? body.cartItems : [];
    if (cartItems.length === 0) {
      return NextResponse.json({ error: "No items to tax" }, { status: 400 });
    }

    const productIds = Array.from(
      new Set(cartItems.filter((item) => !item.isService).map((item) => item.id))
    );
    const serviceIds = Array.from(
      new Set(cartItems.filter((item) => item.isService).map((item) => item.id))
    );

    const [productsRes, servicesRes] = await Promise.all([
      productIds.length
        ? supabase.from("products").select("id, price").in("id", productIds).eq("active", true)
        : Promise.resolve({ data: [] as { id: string; price: number }[], error: null }),
      serviceIds.length
        ? supabase.from("services").select("id, base_price").in("id", serviceIds).eq("active", true)
        : Promise.resolve({ data: [] as { id: string; base_price: number }[], error: null }),
    ]);

    if (productsRes.error || servicesRes.error) {
      return NextResponse.json({ error: "Failed to load pricing" }, { status: 500 });
    }

    const products = productsRes.data || [];
    const services = servicesRes.data || [];
    const lines: TaxLine[] = [];
    let subtotal = 0;

    for (const [index, item] of cartItems.entries()) {
      const quantity = Math.max(1, Math.floor(Number(item.quantity) || 1));
      if (item.isService) {
        const service = services.find((row) => row.id === item.id);
        if (!service) {
          return NextResponse.json(
            { error: "An installation package is no longer available" },
            { status: 400 }
          );
        }
        const amount = Number(service.base_price || 0) * quantity;
        subtotal += amount;
        lines.push({ amount, quantity, reference: `service-${index}-${item.id}` });
      } else {
        const product = products.find((row) => row.id === item.id);
        if (!product) {
          return NextResponse.json(
            { error: "A product in the cart is no longer available" },
            { status: 400 }
          );
        }
        const amount = Number(product.price || 0) * quantity;
        subtotal += amount;
        lines.push({ amount, quantity, reference: `product-${index}-${item.id}` });
      }
    }

    const shipping = round2(Math.max(0, Number(body.shippingFee) || 0));
    const result = await calculateOrderTax({
      lines,
      shipping,
      address: body.address,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 422 });
    }

    return NextResponse.json({
      ...result.tax,
      subtotal: round2(subtotal),
      shipping,
    });
  } catch (error) {
    console.error("Tax quote failed:", error);
    return NextResponse.json({ error: "Could not calculate tax" }, { status: 500 });
  }
}
