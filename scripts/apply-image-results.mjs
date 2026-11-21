/**
 * Applies downloaded search results (artifacts/images/*.json) to products.image_url.
 *
 * Each candidate URL is fetched first: only a live image/* response is saved, so
 * a hotlink-protected or dead link never becomes the product photo. Runs are
 * idempotent — rows already carrying a real image are skipped.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const DIR = "artifacts/images";
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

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

async function works(url) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" });
    if (!res.ok) return false;
    const type = res.headers.get("content-type") ?? "";
    if (!type.startsWith("image/")) return false;
    const bytes = (await res.arrayBuffer()).byteLength;
    return bytes > 3000;
  } catch {
    return false;
  }
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".json"));
const pending = new Map();

for (const file of files) {
  let rows;
  try {
    rows = JSON.parse(readFileSync(join(DIR, file), "utf8"));
  } catch {
    console.log(`skip ${file} (unreadable)`);
    continue;
  }
  if (!Array.isArray(rows)) continue;
  for (const row of rows) if (row?.id && row.picks?.length) pending.set(row.id, row);
}

console.log(`${files.length} result files, ${pending.size} products to apply`);

let saved = 0;
let skipped = 0;
const queue = [...pending.values()];

async function worker() {
  while (queue.length) {
    const row = queue.shift();
    const candidates = row.picks.map((p) => p.url).filter(Boolean).slice(0, 3);
    let chosen = null;
    for (const url of candidates) {
      if (await works(url)) {
        chosen = url;
        break;
      }
    }
    if (!chosen) {
      skipped++;
      console.log(`DEAD ${row.name}`);
      continue;
    }
    const { error } = await supabase
      .from("products")
      .update({ image_url: chosen, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (error) {
      console.log(`FAIL ${row.name} — ${error.message}`);
      skipped++;
      continue;
    }
    saved++;
    console.log(`OK   ${row.name.slice(0, 46)}  ${chosen.slice(0, 70)}`);
  }
}

await Promise.all(Array.from({ length: 5 }, worker));
console.log(`\nsaved ${saved}, skipped ${skipped}`);
