#!/usr/bin/env node
/**
 * Finds a real product photo for every SKU and stores it in products.image_url.
 *
 * The catalog only carries names (no GTIN/MPN), so each product is looked up by
 * its full name + brand through DuckDuckGo's image index, and the best candidate
 * is verified to actually serve an image before it is saved.
 *
 * Usage:
 *   node scripts/fetch-product-images.mjs --limit=100          # first 100 pending
 *   node scripts/fetch-product-images.mjs --brand=Kicker
 *   node scripts/fetch-product-images.mjs --limit=5 --dry-run
 *
 * Progress is kept in .image-cache.json (gitignored) so the script is resumable:
 * a product is considered done once its image_url is no longer a stock photo.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v = "true"] = a.replace(/^--/, "").split("=");
    return [k, v];
  }),
);
const LIMIT = Number(args.get("limit") ?? 100);
const BRAND = args.get("brand") ?? null;
const DRY_RUN = args.has("dry-run");
const CONCURRENCY = Number(args.get("concurrency") ?? 1);
// DuckDuckGo starts answering with a 202 bot challenge above a few requests per
// second, so the throttle is baked in and a challenge triggers a long cooldown.
const DELAY = Number(args.get("delay") ?? 4000);
const COOLDOWN = Number(args.get("cooldown") ?? 30000);
let cooldownUntil = 0;
const CACHE_FILE = ".image-cache.json";

const STOCK_HOSTS = ["images.unsplash.com"];
const BLOCKED_HOSTS = [
  "amazon.", "media-amazon.", "ebay.", "walmart.", "aliexpress.", "alibaba.",
  "pinterest.", "facebook.", "instagram.", "reddit.", "youtube.", "ytimg.",
  "lookaside.", "fbsbx.", "tiktok.", "twitter.", "x.com", "pinimg.",
];

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split("\n")
    .filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, "")];
    }),
);

const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const cache = existsSync(CACHE_FILE) ? JSON.parse(readFileSync(CACHE_FILE, "utf8")) : {};
const saveCache = () => writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1));

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function resolveVqd(query) {
  const res = await fetch(
    `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`,
    { headers: { "User-Agent": UA } },
  );
  const html = await res.text();
  const match = html.match(/vqd=["']?([\d-]+)/) ?? html.match(/vqd=([\d-]+)/);
  return match?.[1] ?? null;
}

/**
 * Image search backends, in order of preference. SerpAPI and Brave need a key
 * and are not throttled; DuckDuckGo needs nothing but blocks datacenter IPs
 * after a handful of queries, so it stays as the keyless fallback.
 */
async function searchSerpApi(query) {
  const key = env.SERPAPI_KEY;
  if (!key) return null;
  const url = `https://serpapi.com/search.json?engine=google_images&q=${encodeURIComponent(query)}&num=10&api_key=${key}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  return (json?.images_results ?? []).map((r) => ({
    title: r.title,
    url: r.link,
    image: r.original ?? r.thumbnail,
    width: r.original_width,
    height: r.original_height,
  }));
}

async function searchBrave(query) {
  const key = env.BRAVE_SEARCH_API_KEY;
  if (!key) return null;
  const url = `https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(query)}&count=10`;
  const res = await fetch(url, { headers: { "X-Subscription-Token": key, Accept: "application/json" } });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  return (json?.results ?? []).map((r) => ({
    title: r.title,
    url: r.url,
    image: r.properties?.url ?? r.thumbnail?.src,
    width: r.properties?.width,
    height: r.properties?.height,
  }));
}

async function searchKeyed(query) {
  return (await searchSerpApi(query)) ?? (await searchBrave(query));
}

async function searchImages(query) {
  const keyed = await searchKeyed(query);
  if (keyed?.length) return keyed;

  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = cooldownUntil - Date.now();
    if (wait > 0) await sleep(wait);

    const vqd = await resolveVqd(query);
    if (!vqd) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    const res = await fetch(
      `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${vqd}&f=,,,&p=1`,
      {
        headers: { "User-Agent": UA, Referer: "https://duckduckgo.com/", Accept: "application/json" },
      },
    );
    if (res.status === 200) {
      const json = await res.json().catch(() => null);
      if (json?.results?.length) return json.results;
    }
    if (res.status === 202) {
      cooldownUntil = Date.now() + COOLDOWN;
      console.log(`      challenged, cooling down ${COOLDOWN / 1000}s`);
    }
    await sleep(2500 * (attempt + 1));
  }
  return [];
}

function blocked(url) {
  return BLOCKED_HOSTS.some((h) => url.includes(h));
}

/** Scores a result: the manufacturer's own page hosting its own image wins. */
function score(result) {
  let points = 0;
  try {
    const imageHost = new URL(result.image).hostname.replace(/^www\./, "");
    const pageHost = new URL(result.url).hostname.replace(/^www\./, "");
    if (imageHost === pageHost) points += 6;
    if (imageHost.split(".").slice(-2).join(".") === pageHost.split(".").slice(-2).join(".")) points += 3;
  } catch {
    return -1;
  }
  const width = Number(result.width) || 0;
  if (width >= 600) points += 3;
  else if (width >= 400) points += 2;
  else if (width >= 200) points += 1;
  if (/\.(jpe?g|png|webp)(\?|$)/i.test(result.image)) points += 2;
  if (/\b(logo|icon|banner|placeholder)\b/i.test(result.image)) points -= 5;
  return points;
}

/** Confirms the URL really serves an image (hotlink protection shows up here). */
async function verifyImage(url) {
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { "User-Agent": UA, Range: "bytes=0-1024" },
      redirect: "follow",
    });
    if (!res.ok) return false;
    return (res.headers.get("content-type") ?? "").startsWith("image/");
  } catch {
    return false;
  }
}

/** The catalog names carry the model number; it is what makes a match reliable. */
function modelOf(product) {
  const tokens = product.name.replace(/[—–].*$/, "").split(/\s+/);
  const model = tokens.find((t) => /^[A-Za-z0-9][A-Za-z0-9-]{2,}$/.test(t) && /\d/.test(t) && /[A-Za-z]/.test(t));
  return model ? model.replace(/[^a-z0-9]/gi, "").toLowerCase() : null;
}

function mentionsModel(result, model) {
  if (!model) return false;
  const haystack = `${result.title ?? ""} ${result.url ?? ""} ${result.image ?? ""}`
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
  return haystack.includes(model);
}

async function findImage(product) {
  const brand = product.brand ?? "";
  const query = (product.name.toLowerCase().startsWith(brand.toLowerCase())
    ? product.name
    : `${brand} ${product.name}`
  ).replace(/\s+/g, " ").trim();
  const cacheKey = query.toLowerCase();
  if (cache[cacheKey]) return { url: cache[cacheKey], query, cached: true };

  const model = modelOf(product);
  const brandSlug = (product.brand ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

  const results = (await searchImages(query))
    .filter((r) => r.image && !blocked(r.image) && !STOCK_HOSTS.some((h) => r.image.includes(h)))
    .map((r) => ({
      ...r,
      points:
        score(r) +
        (mentionsModel(r, model) ? 10 : 0) +
        (brandSlug && r.image.toLowerCase().includes(brandSlug) ? 3 : 0),
    }))
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points)
    .slice(0, 4);

  for (const candidate of results) {
    if (await verifyImage(candidate.image)) {
      cache[cacheKey] = candidate.image;
      return { url: candidate.image, query, cached: false };
    }
  }
  return { url: null, query, cached: false };
}

let query = supabase
  .from("products")
  .select("id, name, brand, image_url")
  .order("name")
  .limit(LIMIT);

// PostgREST's or() wants `*` wildcards; a quoted URL would break the filter.
query = query.or("image_url.ilike.*unsplash*,image_url.is.null");
if (BRAND) query = query.ilike("brand", BRAND);

const { data: products, error } = await query;
if (error) throw new Error(error.message);

console.log(`pending: ${products.length}${BRAND ? ` (brand ${BRAND})` : ""}${DRY_RUN ? " [dry run]" : ""}`);

let updated = 0;
let missed = 0;
let index = 0;

async function worker() {
  while (index < products.length) {
    const product = products[index++];
    const { url, query: q, cached } = await findImage(product);
    if (url) {
      if (!DRY_RUN) {
        const { error: updateError } = await supabase
          .from("products")
          .update({ image_url: url, updated_at: new Date().toISOString() })
          .eq("id", product.id);
        if (updateError) {
          console.log(`FAIL  ${product.name} — ${updateError.message}`);
          continue;
        }
      }
      updated++;
      console.log(`${DRY_RUN ? "MATCH" : "SAVED"} ${product.name}\n      ${q}\n      ${url}${cached ? "  (cached)" : ""}`);
    } else {
      missed++;
      console.log(`MISS  ${product.name}\n      ${q}`);
    }
    saveCache();
    if (!cached) await sleep(DELAY);
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));
saveCache();

console.log(`\nupdated ${updated}, missed ${missed}, total ${products.length}`);
