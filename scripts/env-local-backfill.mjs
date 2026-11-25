#!/usr/bin/env bun
/**
 * Backfills .env.local with every key documented in .env.example.
 *
 * - Existing values are never touched: the file is only appended to.
 * - A backup is written before anything changes.
 * - Placeholders from .env.example are NOT copied (a value like
 *   "https://<your-project>.vercel.app" would be worse than no value at all).
 *   New keys are added empty, except:
 *     * the site-URL trio, which points at local dev;
 *     * the token-signing secrets, which get fresh random values.
 * - Only key names are printed, never values.
 *
 *   bun scripts/env-local-backfill.mjs [--dry-run]
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const dryRun = process.argv.includes("--dry-run");
const examplePath = ".env.example";
const localPath = ".env.local";

if (!existsSync(examplePath)) {
  console.error(".env.example is missing.");
  process.exit(1);
}

function keysFrom(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.replace(/^#\s?/, "").trim())
    .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
    .map((line) => line.slice(0, line.indexOf("=")));
}

const documented = [...new Set(keysFrom(examplePath))];
const localText = existsSync(localPath) ? readFileSync(localPath, "utf8") : "";
const present = new Set(keysFrom(localPath));

/** Values a fresh local file should start with, rather than empty. */
const seed = new Map([
  // NEXT_PUBLIC_SITE_URL is deliberately left empty: it is baked into the build,
  // so a localhost value would ship to production and break customer links.
  ["BETTER_AUTH_URL", "http://localhost:3000"],
  ["NEXT_PUBLIC_BETTER_AUTH_URL", "http://localhost:3000"],
  ["CRON_SECRET", randomBytes(32).toString("hex")],
  ["BOOKING_ACCESS_SECRET", randomBytes(32).toString("hex")],
  ["TECH_SESSION_SECRET", randomBytes(32).toString("hex")],
]);

const missing = documented.filter((key) => !present.has(key));
if (!missing.length) {
  console.log(`.env.local already documents all ${documented.length} keys.`);
  process.exit(0);
}

const blocks = missing.map((key) => `${key}=${seed.get(key) ?? ""}`);
const header = [
  "",
  "# ---------------------------------------------------------------------------",
  "# Keys below were added by scripts/env-local-backfill.mjs from .env.example.",
  '# Empty means "not configured here": the app treats it as unset.',
  "# ---------------------------------------------------------------------------",
].join("\n");

const addition = `${header}\n${blocks.join("\n")}\n`;

console.log(`adding ${missing.length} key(s) to ${localPath}:`);
for (const key of missing) console.log(`  ${key}`);

if (dryRun) {
  console.log("\ndry run: nothing written.");
  process.exit(0);
}

if (existsSync(localPath)) copyFileSync(localPath, `${localPath}.bak`);
const base = localText.endsWith("\n") || !localText ? localText : `${localText}\n`;
writeFileSync(localPath, base + addition);

console.log(`\nwrote ${localPath} (backup at ${localPath}.bak); now ${keysFrom(localPath).length} keys.`);
