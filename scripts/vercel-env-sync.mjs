#!/usr/bin/env bun
/**
 * Copies the app's runtime configuration into the Vercel project that
 * VERCEL_TOKEN can see, then leaves the deployment to `vercel deploy`.
 *
 *   bun scripts/vercel-env-sync.mjs --dry-run   # list names only, no API calls
 *   bun scripts/vercel-env-sync.mjs             # upsert into production + preview
 *
 * Values are read from .env.local (or .env.vercel.local) and sent straight to
 * the Vercel API. Nothing is printed except variable names and HTTP status, so
 * no secret ever reaches the terminal or a transcript.
 *
 * Keys the app needs but that are not present locally (third-party API keys),
 * and keys whose value must match the deployed origin, are reported as missing
 * rather than invented. Generated secrets (cron, token signing) are created
 * once and stored in .env.vercel.local so repeat runs keep the same values.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const dryRun = process.argv.includes("--dry-run");
const token = process.env.VERCEL_TOKEN || process.env.vercel_token;
const projectId = process.env.VERCEL_PROJECT_ID || "prj_DmlkAuSH7g1AGiljksAb2ggZLqpQ";
const teamId = process.env.VERCEL_TEAM_ID || "team_nNB3J0a1q5ZvMZ69VytFXyw2";
// The project's production domain; override with SITE_URL when it changes.
const siteUrl = process.env.SITE_URL || "https://map-mobile-site-tstsalazar92-5102.vercel.app";

if (!token && !dryRun) {
  console.error("VERCEL_TOKEN is not set in the environment.");
  process.exit(1);
}

function parseEnvFile(path) {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(line))
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i), line.slice(i + 1).replace(/^["']|["']$/g, "")];
      }),
  );
}

const local = parseEnvFile(".env.local");
const generatedPath = ".env.vercel.local";
const generated = parseEnvFile(generatedPath);

function generatedSecret(key) {
  if (!generated[key]) {
    generated[key] = randomBytes(32).toString("hex");
    writeFileSync(
      generatedPath,
      Object.entries(generated)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n") + "\n",
    );
  }
  return generated[key];
}

// Copied from .env.local when present.
const carried = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "STRIPE_SECRET_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  "DATABASE_URL",
  "DIRECT_URL",
  "BETTER_AUTH_SECRET",
];

// Derived from the deployment itself.
const derived = {
  NEXT_PUBLIC_SITE_URL: siteUrl,
  BETTER_AUTH_URL: siteUrl,
  NEXT_PUBLIC_BETTER_AUTH_URL: siteUrl,
};

// Secrets this app must have but no local copy exists for.
const toGenerate = ["CRON_SECRET", "BOOKING_ACCESS_SECRET", "TECH_SESSION_SECRET"];

// Needed for full functionality, deliberately not invented.
const stillMissing = [
  "STRIPE_WEBHOOK_SECRET",
  "OPENAI_API_KEY",
  "RESEND_API_KEY",
  "ELEVENLABS_API_KEY",
  "NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN",
];

const entries = [];
for (const key of carried) {
  if (local[key]) entries.push([key, local[key]]);
  else entries.push([key, null]);
}
for (const [key, value] of Object.entries(derived)) entries.push([key, value]);
for (const key of toGenerate) entries.push([key, generatedSecret(key)]);

const present = entries.filter(([, value]) => value);
const absent = entries.filter(([, value]) => !value).map(([key]) => key);

console.log(`project ${projectId} (team ${teamId}) -> ${siteUrl}`);
console.log(`to write: ${present.length} variable(s)`);
for (const [key] of present) console.log(`  ${key}`);
if (absent.length) {
  console.log(`no local value, skipped: ${absent.join(", ")}`);
}
const missing = stillMissing.filter((key) => !local[key] && !generated[key]);
if (missing.length) console.log(`must be added by hand: ${missing.join(", ")}`);

if (dryRun) {
  console.log("\ndry run: nothing sent to Vercel.");
  process.exit(0);
}

let failures = 0;
for (const [key, value] of present) {
  const response = await fetch(
    `https://api.vercel.com/v10/projects/${projectId}/env?upsert=true&teamId=${teamId}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ key, value, type: "encrypted", target: ["production", "preview"] }),
    },
  );
  if (!response.ok) {
    failures += 1;
    const body = await response.text();
    console.log(`  ${key}: FAILED ${response.status} ${body.slice(0, 160)}`);
  } else {
    console.log(`  ${key}: ok ${response.status}`);
  }
}

console.log(failures ? `\n${failures} variable(s) failed.` : "\nall variables written.");
process.exit(failures ? 1 : 0);
