// Prints the next N products that still need a real photo, as id|name pairs.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const limit = Number(process.argv[2] ?? 100);
const offset = Number(process.argv[3] ?? 0);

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

const { data, error, count } = await supabase
  .from("products")
  .select("id, name", { count: "exact" })
  .or("image_url.ilike.*unsplash*,image_url.is.null")
  .order("name")
  .range(offset, offset + limit - 1);

if (error) throw new Error(error.message);
// Searches only need the brand, the model number and a couple of descriptive
// words; the rest of the catalog name only adds noise to the query.
const compact = (name) => {
  const [head, tail = ""] = name.split(/[—–]/).map((part) => part.trim());
  const words = tail.split(/\s+/).slice(0, 3).join(" ");
  return `${head} ${words}`.trim();
};

console.log(JSON.stringify({ pending: count, offset, batch: data.map((p) => `${p.id}|${compact(p.name)}`) }));
