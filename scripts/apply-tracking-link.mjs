import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const env = fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8");
for (const line of env.split("\n")) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}

const sql = fs.readFileSync(path.join(process.cwd(), "schema_tracking_link.sql"), "utf8");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query(sql);
const { rows } = await client.query(
  "select column_name from information_schema.columns where table_name='bookings' and column_name='tracking_token'"
);
console.log("tracking_token column:", rows.length > 0);
await client.end();
