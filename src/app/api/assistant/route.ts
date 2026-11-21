import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { BUSINESS_ADDRESS_LINE, BUSINESS_PHONE_DISPLAY, INSTALL_EMAIL } from "@/lib/business-contact";
import { callerKey, isSameOrigin } from "@/lib/request-guard";
import { checkRateLimit } from "@/lib/rate-limit";

/** One shopper should not be able to burn the model budget on their own. */
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 10 * 60_000;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

type ChatMessage = { role: "user" | "assistant"; content: string };

type ProductCard = {
  id: string;
  name: string;
  price: number;
  category: string | null;
  sub_category: string | null;
  image_url: string | null;
};

type ServiceQuote = {
  id: string;
  name: string;
  base_price: number;
  estimated_time: number | null;
  category: string | null;
};

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://site-cf488ec2f9b84b9b8621f8d4b82946fd.freebuff.page";

const BUSINESS_CONTEXT = `You are MAP Assistant for MAPmobile, a mobile automotive electronics installation company in the Denver Metro area (Colorado).
Contact: ${BUSINESS_PHONE_DISPLAY}, ${INSTALL_EMAIL}. Address: ${BUSINESS_ADDRESS_LINE} — mobile service across the Denver Metro. Website: ${SITE_URL}.
Services: remote starts, car audio, speakers, amplifiers, subwoofers, security alarms, dash cams, OEM integration/DSP, marine audio, head units. We come to the customer.
Checkout: ${SITE_URL}/checkout/cart — one checkout handles product shipping or installation, including free installation with product purchases and paid install packages.
Payments: ${SITE_URL}/checkout/cart — full payment, 30% deposit, or pay-on-arrival (30% + $10 fee). Deposits and cancellations follow the posted policies.
Hours come from the booking system; never invent availability. Installations commonly take 2-4 hours depending on the job.
Be concise (2-4 short sentences), friendly, and practical. Never invent prices, stock, or appointment times: use tools. For product questions, search the catalog and mention the price and that installation can be added at booking. Always offer the next action (book, view products, checkout) with a link.`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "search_products",
      description: "Search the MAPmobile product catalog by name, brand, category, or keywords. Returns products with prices.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Product keywords, e.g. 'remote start', 'Kicker subwoofer', 'dash cam'." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_services",
      description: "Search installation packages/services and get their base price and estimated installation time.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Installation keywords, e.g. 'remote start', 'speakers', 'dash cam'." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_business_hours",
      description: "Get the current bookable business hours from the scheduling system.",
      parameters: { type: "object", properties: {} },
    },
  },
];

function cleanTerm(value: string): string {
  return value.replace(/[,()%]/g, " ").replace(/\s+/g, " ").trim();
}

function toProduct(row: any): ProductCard {
  return {
    id: row.id,
    name: row.name,
    price: Number(row.price || 0),
    category: row.category ?? null,
    sub_category: row.sub_category ?? null,
    image_url: row.image_url ?? null,
  };
}

function toService(row: any): ServiceQuote {
  return {
    id: row.id,
    name: row.name,
    base_price: Number(row.base_price || 0),
    estimated_time: row.estimated_time ?? null,
    category: row.category ?? null,
  };
}

async function searchProducts(query: string): Promise<ProductCard[]> {
  const term = cleanTerm(query);
  if (!term) return [];
  const run = async (value: string) => {
    const { data } = await supabase
      .from("products")
      .select("id,name,price,category,sub_category,image_url")
      .eq("active", true)
      .or(`name.ilike.%${value}%,description.ilike.%${value}%,brand.ilike.%${value}%`)
      .limit(12);
    const lowered = value.toLowerCase();
    return (data || [])
      .sort((a: any, b: any) => {
        const aRelevant = String(a.name || "").toLowerCase().includes(lowered) ? 1 : 0;
        const bRelevant = String(b.name || "").toLowerCase().includes(lowered) ? 1 : 0;
        if (aRelevant !== bRelevant) return bRelevant - aRelevant;
        return Number(b.price || 0) - Number(a.price || 0);
      })
      .slice(0, 5)
      .map(toProduct);
  };
  let results = await run(term);
  if (results.length === 0 && term.includes(" ")) {
    results = await run(term.split(" ")[0]);
  }
  return results;
}

async function searchServices(query: string): Promise<ServiceQuote[]> {
  const term = cleanTerm(query);
  if (!term) return [];
  const run = async (value: string) => {
    const { data } = await supabase
      .from("services")
      .select("id,name,base_price,estimated_time,category")
      .eq("active", true)
      .or(`name.ilike.%${value}%,description.ilike.%${value}%,category.ilike.%${value}%`)
      .order("base_price", { ascending: true })
      .limit(4);
    return (data || []).map(toService);
  };
  let results = await run(term);
  if (results.length === 0 && term.includes(" ")) {
    results = await run(term.split(" ")[0]);
  }
  return results;
}

function formatHour(value: string | null): string {
  if (!value) return "";
  const [hourText, minuteText] = value.split(":");
  let hour = Number(hourText);
  const minute = minuteText || "00";
  const period = hour >= 12 ? "PM" : "AM";
  if (hour > 12) hour -= 12;
  if (hour === 0) hour = 12;
  return `${hour}:${minute.slice(0, 2)} ${period}`;
}

async function getBusinessHours(): Promise<string> {
  const { data } = await supabase
    .from("availability_settings")
    .select("day_of_week,is_active,start_time,end_time")
    .order("day_of_week");

  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const active = (data || []).filter((row: any) => row.is_active);
  if (active.length === 0) {
    return "Our online booking calendar shows the current open windows. Normal mobile installation hours are 9:00 AM to 6:00 PM, Monday through Saturday.";
  }

  const byWindow = new Map<string, string[]>();
  for (const row of active) {
    const window = `${formatHour(row.start_time)} - ${formatHour(row.end_time)}`;
    byWindow.set(window, [...(byWindow.get(window) || []), days[row.day_of_week]]);
  }
  return Array.from(byWindow.entries())
    .map(([window, names]) => `${names.join(", ")}: ${window}`)
    .join("; ");
}

function money(value: number): string {
  return `$${value.toFixed(2)}`;
}

async function runTool(name: string, args: any): Promise<any> {
  if (name === "search_products") {
    return { products: await searchProducts(String(args?.query || "")) };
  }
  if (name === "search_services") {
    return { services: await searchServices(String(args?.query || "")) };
  }
  if (name === "get_business_hours") {
    return { hours: await getBusinessHours() };
  }
  return { error: "Unknown tool" };
}

function quoteLines(services: ServiceQuote[]): string {
  return services
    .slice(0, 3)
    .map((service) => {
      const hours = service.estimated_time ? ` (~${Math.max(1, Math.round(service.estimated_time / 60))} hr)` : "";
      return `${service.name} from ${money(service.base_price)} installed${hours}`;
    })
    .join("; ");
}

function productLines(products: ProductCard[]): string {
  return products
    .slice(0, 4)
    .map((product) => `${product.name} — ${money(product.price)}`)
    .join("; ");
}

function linkSet(kind: "general" | "booking" | "payment" | "products") {
  const links = [
    { label: "Book installation", href: "/book" },
    { label: "Shop products", href: "/products" },
    { label: "Checkout", href: "/checkout/cart" },
  ];
  if (kind === "booking") return [links[0], links[1]];
  if (kind === "payment") return [links[2], links[0]];
  if (kind === "products") return [links[1], links[0]];
  return links;
}

async function localAnswer(text: string): Promise<{ reply: string; products: ProductCard[]; links: any[] }> {
  const lower = text.toLowerCase();

  if (/^(hi|hey|hello|yo|good (morning|afternoon|evening))\b/.test(lower)) {
    return {
      reply: "Hey! I can help you find gear, estimate install time, check hours, or start a booking. What are you working on?",
      products: [],
      links: linkSet("general"),
    };
  }

  if (/(hour|open|close|what time|availability|available)/.test(lower)) {
    const hours = await getBusinessHours();
    return {
      reply: `Current bookable hours: ${hours}. The booking calendar shows real openings — pick a date and it will list the available windows.`,
      products: [],
      links: linkSet("booking"),
    };
  }

  if (/(book|appointment|schedule|install date|reserve)/.test(lower)) {
    return {
      reply: "You can check out online in a couple of minutes: add products or an install package, then choose shipping or free installation in the same checkout, pick your vehicle, and select a window. Product-only orders that ship can still check out as a guest; installation scheduling uses your account.",
      products: [],
      links: linkSet("booking"),
    };
  }

  if (/(pay|payment|deposit|financ|card|refund|cancel)/.test(lower)) {
    return {
      reply: "Checkout supports full payment, a 30% deposit, or pay-on-arrival (30% plus a $10 arrival fee). Deposits are refundable per the posted policy; cancellations inside 24 hours incur the restocking fee.",
      products: [],
      links: linkSet("payment"),
    };
  }

  // Product/quote search: strip conversational filler and look for catalog hits.
  const cleaned = text
    .replace(/[?!.,]/g, " ")
    .replace(/\b(do you|can you|have|carry|sell|looking for|i need|i want|how much|price|cost|quote|for|a|an|the|my|is|are|of|on|with|and|please)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length >= 2) {
    const [services, products] = await Promise.all([searchServices(cleaned), searchProducts(cleaned)]);
    if (services.length > 0 || products.length > 0) {
      const parts: string[] = [];
      if (services.length > 0) parts.push(`Install options: ${quoteLines(services)}.`);
      if (products.length > 0) parts.push(`Products I found: ${productLines(products)}.`);
      parts.push("Prices are before any vehicle-specific extras; the booking flow confirms the final quote.");
      return {
        reply: parts.join(" "),
        products,
        links: linkSet(services.length > 0 ? "booking" : "products"),
      };
    }
  }

  return {
    reply: `I can help with product recommendations, installation pricing and timing, business hours, bookings, and payments. Tell me what vehicle and what you want installed, or call ${BUSINESS_PHONE_DISPLAY}.`,
    products: [],
    links: linkSet("general"),
  };
}

async function aiAnswer(
  messages: ChatMessage[]
): Promise<{ reply: string; products: ProductCard[]; links: any[]; source: "ai" | "local" }> {
  const convo: any[] = [
    { role: "system", content: BUSINESS_CONTEXT },
    ...messages.slice(-8).map((message) => ({ role: message.role, content: message.content })),
  ];
  const collected: ProductCard[] = [];

  for (let round = 0; round < 3; round++) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        messages: convo,
        tools: TOOLS,
        tool_choice: "auto",
        temperature: 0.4,
        max_tokens: 400,
      }),
    });

    if (!response.ok) throw new Error(`OpenAI ${response.status}`);

    const data = await response.json();
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error("Empty AI response");
    convo.push(message);

    if (!message.tool_calls || message.tool_calls.length === 0) {
      const replyText = String(message.content || "").trim();
      if (!replyText) throw new Error("Empty AI text");
      return {
        reply: replyText,
        products: collected,
        links: linkSet(/(book|appointment|schedule)/i.test(replyText) ? "booking" : "general"),
        source: "ai",
      };
    }

    for (const call of message.tool_calls) {
      let args: any = {};
      try {
        args = JSON.parse(call.function?.arguments || "{}");
      } catch {
        args = {};
      }
      const result = await runTool(call.function?.name || "", args);
      if (Array.isArray(result.products)) collected.push(...result.products);
      convo.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
    }
  }

  throw new Error("Too many tool rounds");
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const limit = await checkRateLimit(`assistant:${callerKey(request)}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "You've sent a lot of messages — give me a minute and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }
    );
  }

  try {
    const body = await request.json();
    const messages: ChatMessage[] = Array.isArray(body?.messages)
      ? body.messages
          .filter((message: any) => message && (message.role === "user" || message.role === "assistant"))
          .map((message: any) => ({ role: message.role, content: String(message.content || "").slice(0, 2000) }))
          .slice(-10)
      : [];

    const last = [...messages].reverse().find((message) => message.role === "user");
    if (!last || !last.content.trim()) {
      return NextResponse.json({ error: "Message required" }, { status: 400 });
    }

    if (OPENAI_API_KEY) {
      try {
        const answer = await aiAnswer(messages);
        return NextResponse.json(answer);
      } catch (error) {
        console.error("Assistant AI failed, using local fallback:", error);
      }
    }

    const local = await localAnswer(last.content);
    return NextResponse.json({ ...local, source: "local" });
  } catch (error) {
    console.error("Assistant error:", error);
    return NextResponse.json({ error: "Assistant unavailable" }, { status: 500 });
  }
}
