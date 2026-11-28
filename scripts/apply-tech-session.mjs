import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const env = fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8");
for (const line of env.split("\n")) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
}

const sql = fs.readFileSync(path.join(process.cwd(), "schema_tech_session.sql"), "utf8");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
await client.query(sql);
const { rows } = await client.query(
  "select column_name, column_default from information_schema.columns where table_name='profiles' and column_name='session_version'"
);
console.log("session_version column:", rows[0] ?? "missing");
await client.end();
