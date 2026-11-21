import pg from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const client = new pg.Client({
  connectionString,
  ssl: connectionString.includes('sslmode=disable') ? false : { rejectUnauthorized: false },
});

try {
  await client.connect();

  await client.query(`
    ALTER TABLE public.profiles
      ADD COLUMN IF NOT EXISTS phone_number text
  `);

  await client.query(`
    ALTER TABLE public.profiles
      ADD COLUMN IF NOT EXISTS preferences jsonb NOT NULL DEFAULT '{}'::jsonb
  `);

  const { rows } = await client.query(`
    SELECT column_name, data_type
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'profiles'
       AND column_name IN ('phone_number', 'preferences')
     ORDER BY column_name
  `);

  console.log('profiles columns ready:', rows.map((row) => `${row.column_name}:${row.data_type}`).join(', '));
} catch (error) {
  console.error('Profile schema update failed:', error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
