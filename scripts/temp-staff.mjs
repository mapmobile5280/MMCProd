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

const action = process.argv[2];
const role = process.argv[3] || "manager";

if (action === "create") {
  const email = `qa.${role}.${Date.now()}@mapmobile.test`;
  const password = `Qa!${Math.random().toString(36).slice(2, 10)}9`;
  const response = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const body = await response.json();
  if (!response.ok) {
    console.error("create failed", response.status, body.message ?? body);
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  await client.query(
    `insert into public.profiles (id, email, full_name, first_name, role, status)
     values ($1, $2, $3, 'QA', $4, 'active')
     on conflict (id) do update set role = $4`,
    [body.id, email, `QA ${role}`, role]
  );
  await client.end();

  fs.writeFileSync("scripts/.qa-staff.json", JSON.stringify({ id: body.id, email, password, role }));
  console.log("created", body.id, role);
}

if (action === "delete") {
  const record = JSON.parse(fs.readFileSync("scripts/.qa-staff.json", "utf8"));
  const response = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users/${record.id}`, {
    method: "DELETE",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  const client = new pg.Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  await client.query("delete from public.profiles where id = $1", [record.id]);
  await client.end();
  fs.rmSync("scripts/.qa-staff.json", { force: true });
  console.log("deleted", record.id, response.status);
}
