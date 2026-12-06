import fs from "node:fs";
import pg from "pg";

const env = Object.fromEntries(
  fs
    .readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .filter((line) => line.includes("=") && !line.trim().startsWith("#"))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^['"]|['"]$/g, "")];
    })
);

const client = new pg.Client({
  connectionString: env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

await client.connect();

const tables = process.argv.slice(2);
for (const table of tables) {
  const cols = await client.query(
    "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position",
    [table]
  );
  const count = await client.query(`select count(*)::int as n from public.${table}`);
  console.log(`== ${table} (${count.rows[0].n} rows) ==`);
  console.log(cols.rows.map((r) => `${r.column_name}:${r.data_type}`).join(", "));
}

await client.end();
