import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import * as sqliteSchema from "./auth-schema-sqlite";
import { Resend } from "resend";

/** D1's HTTP binding, which is what a Worker can hold between requests. */
type AuthDatabase = Parameters<typeof drizzleD1>[0] & {
  prepare(sql: string): { run(): Promise<unknown> };
};



/**
 * better-auth's tables, created on first use.
 *
 * A Worker cannot keep a Postgres socket alive across requests — better-auth's
 * own Cloudflare guide rules out a pg pool — so auth identities live in D1 and
 * are queried over the platform binding. The app's business data stays in
 * Supabase. Every statement is idempotent, so this is safe on every cold start.
 */
const AUTH_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS "user" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" INTEGER NOT NULL,
  "image" TEXT,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  "role" TEXT DEFAULT 'customer',
  "firstName" TEXT,
  "lastName" TEXT,
  "phone" TEXT,
  "stripeCustomerId" TEXT
);
CREATE TABLE IF NOT EXISTS "session" (
  "id" TEXT PRIMARY KEY,
  "expiresAt" INTEGER NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS "account" (
  "id" TEXT PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" INTEGER,
  "refreshTokenExpiresAt" INTEGER,
  "scope" TEXT,
  "password" TEXT,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS "verification" (
  "id" TEXT PRIMARY KEY,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" INTEGER NOT NULL,
  "createdAt" INTEGER,
  "updatedAt" INTEGER
);
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session"("userId");
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account"("userId");
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification"("identifier");
`;

/**
 * The same statements one at a time.
 *
 * D1's `exec()` splits its input with its own parser, which mangles quoted
 * identifiers (`CREATE TABLE IF NOT EXISTS "user" (` came back as incomplete
 * input), so each statement is prepared and run on its own.
 */
const AUTH_SCHEMA_STATEMENTS = AUTH_SCHEMA_SQL.split(";")
  .map((statement) => statement.trim())
  .filter(Boolean);

/**
 * The same tables in Postgres, for hosts that have no D1 binding (Vercel).
 *
 * Every statement is idempotent and matches the columns already present in
 * Supabase, so a cold start on a fresh database builds the schema and an
 * existing one is left untouched.
 */
const AUTH_PG_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS "user" (
  "id" TEXT PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "emailVerified" BOOLEAN NOT NULL,
  "image" TEXT,
  "createdAt" TIMESTAMP NOT NULL,
  "updatedAt" TIMESTAMP NOT NULL,
  "role" TEXT DEFAULT 'customer',
  "firstName" TEXT,
  "lastName" TEXT,
  "phone" TEXT,
  "stripeCustomerId" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "user_email_key" ON "user" ("email");
CREATE TABLE IF NOT EXISTS "session" (
  "id" TEXT PRIMARY KEY,
  "expiresAt" TIMESTAMP NOT NULL,
  "token" TEXT NOT NULL,
  "createdAt" TIMESTAMP NOT NULL,
  "updatedAt" TIMESTAMP NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "session_token_key" ON "session" ("token");
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session" ("userId");
CREATE TABLE IF NOT EXISTS "account" (
  "id" TEXT PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMP,
  "refreshTokenExpiresAt" TIMESTAMP,
  "scope" TEXT,
  "password" TEXT,
  "createdAt" TIMESTAMP NOT NULL,
  "updatedAt" TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account" ("userId");
CREATE TABLE IF NOT EXISTS "verification" (
  "id" TEXT PRIMARY KEY,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" TIMESTAMP NOT NULL,
  "createdAt" TIMESTAMP,
  "updatedAt" TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification" ("identifier");
`;

const AUTH_PG_SCHEMA_STATEMENTS = AUTH_PG_SCHEMA_SQL.split(";")
  .map((statement) => statement.trim())
  .filter(Boolean);

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// Customer mail must come from a verified domain. Never fall back to Resend's
// test sender, which only delivers to the account owner.
const EMAIL_FROM = process.env.RESEND_FROM_EMAIL?.trim() || "";

function authTrustedOrigins(): string[] {
  const candidates = [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.BETTER_AUTH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
    "https://mapmobileco.vercel.app",
    "http://localhost:3000",
    "http://localhost:3001",
  ];
  const origins = new Set<string>();
  for (const value of candidates) {
    const raw = value?.trim();
    if (!raw) continue;
    try {
      origins.add(new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).origin);
    } catch {
      // Ignore malformed env values rather than trusting every origin.
    }
  }
  return [...origins];
}

/**
 * Google sign-in through better-auth.
 *
 * This is the app's own OAuth client, so it does not depend on the Supabase
 * project's Google provider being enabled. When the credentials are missing the
 * provider is simply absent, and the button falls back to Supabase's flow.
 * Authorised redirect URI: <site>/api/auth/callback/google
 */
const googleProvider =
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          prompt: "select_account" as const,
        },
      }
    : undefined;

/** Whatever adapter better-auth was handed: D1's SQLite or Postgres. */
type AuthAdapter = Parameters<typeof betterAuth>[0]["database"];

function d1Adapter(database: AuthDatabase): AuthAdapter {
  return drizzleAdapter(drizzleD1(database, { schema: sqliteSchema }), {
    provider: "sqlite",
    schema: sqliteSchema,
  });
}

let postgresAdapterPromise: Promise<AuthAdapter> | null = null;

/**
 * better-auth on the Supabase Postgres database.
 *
 * Imported lazily so the Cloudflare build never pulls a TCP driver into the
 * Worker bundle: D1 wins there and this branch is never reached.
 */
function postgresAdapter(): Promise<AuthAdapter> {
  postgresAdapterPromise ??= (async () => {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error(
        "The auth database is unavailable: no Cloudflare D1 binding (DB) and no DATABASE_URL",
      );
    }
    const [{ default: postgres }, { drizzle: drizzlePg }, pgSchema] =
      await Promise.all([
        import("postgres"),
        import("drizzle-orm/postgres-js"),
        import("./auth-schema-pg"),
      ]);
    const client = postgres(url, { prepare: false, max: 1, ssl: "require" });
    for (const statement of AUTH_PG_SCHEMA_STATEMENTS) {
      await client.unsafe(statement);
    }
    return drizzleAdapter(drizzlePg(client, { schema: pgSchema }), {
      provider: "pg",
      schema: pgSchema,
    });
  })();
  return postgresAdapterPromise;
}

function createAuth(database: AuthAdapter) {
  return betterAuth({
    database,
    session: {
        expiresIn: 3600, // 1 hour
        updateAge: 600, // Update session every 10 minutes of activity
    },
    emailAndPassword: {
        enabled: true,
    },
    socialProviders: googleProvider,
    emailVerification: {
        async sendVerificationEmail({ user, url }: { user: { email: string; name?: string }; url: string }) {
            if (!resend || !EMAIL_FROM) {
                console.error("Email is not configured (RESEND_API_KEY and RESEND_FROM_EMAIL are required). Cannot send verification email.");
                return;
            }
            await resend.emails.send({
                from: EMAIL_FROM,
                to: user.email,
                subject: "Verify your email - MAPmobile Co",
                html: `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="utf-8">
                        <title>Verify Your Identity - MAPmobile Co</title>
                        <style>
                            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; line-height: 1.6; color: #ffffff; background-color: #050505; margin: 0; padding: 0; }
                            .container { max-width: 600px; margin: 40px auto; background-color: #0a0a0a; border: 1px solid #1a1a1a; border-radius: 24px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
                            .header { background: linear-gradient(135deg, #0066ff 0%, #0044aa 100%); padding: 60px 40px; text-align: center; }
                            .logo { font-size: 32px; font-weight: 900; letter-spacing: -1px; color: #ffffff; margin-bottom: 10px; }
                            .logo span { color: #99ccff; }
                            .content { padding: 40px; text-align: center; }
                            h1 { font-size: 28px; font-weight: 800; margin-bottom: 20px; color: #ffffff; text-transform: uppercase; letter-spacing: -0.5px; }
                            p { font-size: 16px; color: #a0a0a0; margin-bottom: 30px; }
                            .button { display: inline-block; padding: 18px 40px; background: linear-gradient(135deg, #0066ff 0%, #0044aa 100%); color: #ffffff !important; text-decoration: none; border-radius: 16px; font-weight: 800; font-size: 16px; text-transform: uppercase; letter-spacing: 1px; box-shadow: 0 10px 20px rgba(0, 102, 255, 0.2); transition: all 0.3s ease; }
                            .footer { padding: 30px 40px; background-color: #050505; text-align: center; border-top: 1px solid #1a1a1a; }
                            .footer p { font-size: 12px; color: #444444; margin: 5px 0; text-transform: uppercase; letter-spacing: 2px; font-weight: 700; }
                        </style>
                    </head>
                    <body>
                        <div class="container">
                            <div class="header">
                                <div class="logo">MAP<span>mobile</span> CO</div>
                                <div style="font-size: 14px; font-weight: 700; letter-spacing: 3px; color: rgba(255,255,255,0.6); text-transform: uppercase;">Premium Mobile Electronics</div>
                            </div>
                            <div class="content">
                                <h1>Verify Your Identity</h1>
                                <p>Welcome, ${user.name}. You're just one step away from accessing professional-grade mobile electronics and expert installation services.</p>
                                <a href="${url}" class="button">Confirm Account</a>
                                <p style="margin-top: 30px; font-size: 14px;">If the button above doesn't work, copy and paste this link into your browser:</p>
                                <p style="font-size: 12px; color: #444444; word-break: break-all;">${url}</p>
                            </div>
                            <div class="footer">
                                <p>&copy; 2025 MAPmobile CO. ALL RIGHTS RESERVED.</p>
                                <p>PROFESSIONAL INSTALLATION | PREMIUM GEAR</p>
                            </div>
                        </div>
                    </body>
                    </html>
                `,
            });
        },
        async sendResetPassword({ user, url }: { user: { email: string; name?: string }; url: string }) {
            if (!resend || !EMAIL_FROM) {
                console.error("Email is not configured (RESEND_API_KEY and RESEND_FROM_EMAIL are required). Cannot send reset password email.");
                return;
            }
            await resend.emails.send({
                from: EMAIL_FROM,
                to: user.email,
                subject: "Reset your password - MAPmobile Co",
                html: `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="utf-8">
                        <title>Reset Your Password - MAPmobile Co</title>
                        <style>
                            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; line-height: 1.6; color: #ffffff; background-color: #050505; margin: 0; padding: 0; }
                            .container { max-width: 600px; margin: 40px auto; background-color: #0a0a0a; border: 1px solid #1a1a1a; border-radius: 24px; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
                            .header { background: linear-gradient(135deg, #0066ff 0%, #0044aa 100%); padding: 60px 40px; text-align: center; }
                            .logo { font-size: 32px; font-weight: 900; letter-spacing: -1px; color: #ffffff; margin-bottom: 10px; }
                            .logo span { color: #99ccff; }
                            .content { padding: 40px; text-align: center; }
                            h1 { font-size: 28px; font-weight: 800; margin-bottom: 20px; color: #ffffff; text-transform: uppercase; letter-spacing: -0.5px; }
                            p { font-size: 16px; color: #a0a0a0; margin-bottom: 30px; }
                            .button { display: inline-block; padding: 18px 40px; background: linear-gradient(135deg, #0066ff 0%, #0044aa 100%); color: #ffffff !important; text-decoration: none; border-radius: 16px; font-weight: 800; font-size: 16px; text-transform: uppercase; letter-spacing: 1px; box-shadow: 0 10px 20px rgba(0, 102, 255, 0.2); transition: all 0.3s ease; }
                            .footer { padding: 30px 40px; background-color: #050505; text-align: center; border-top: 1px solid #1a1a1a; }
                            .footer p { font-size: 12px; color: #444444; margin: 5px 0; text-transform: uppercase; letter-spacing: 2px; font-weight: 700; }
                        </style>
                    </head>
                    <body>
                        <div class="container">
                            <div class="header">
                                <div class="logo">MAP<span>mobile</span> CO</div>
                                <div style="font-size: 14px; font-weight: 700; letter-spacing: 3px; color: rgba(255,255,255,0.6); text-transform: uppercase;">Premium Mobile Electronics</div>
                            </div>
                            <div class="content">
                                <h1>Reset Your Password</h1>
                                <p>Hello ${user.name}. We received a request to reset your password. If you made this request, click the button below to secure your account.</p>
                                <a href="${url}" class="button">Reset Password</a>
                                <p style="margin-top: 30px; font-size: 14px;">If the button above doesn't work, copy and paste this link into your browser:</p>
                                <p style="font-size: 12px; color: #444444; word-break: break-all;">${url}</p>
                            </div>
                            <div class="footer">
                                <p>&copy; 2025 MAPmobile CO. ALL RIGHTS RESERVED.</p>
                                <p>PROFESSIONAL INSTALLATION | PREMIUM GEAR</p>
                            </div>
                        </div>
                    </body>
                    </html>
                `,
            });
        },
    },
    trustedOrigins: authTrustedOrigins(),
  });
}

let authInstance: ReturnType<typeof createAuth> | null = null;

/**
 * The database this runtime can actually reach.
 *
 * Cloudflare (Workers, and `next dev` through Wrangler) exposes the D1 binding,
 * so `user`/`session`/`account`/`verification` live there. A Vercel Node
 * deployment has no such binding — `getCloudflareContext` throws — and uses the
 * Postgres database in DATABASE_URL instead.
 */
async function resolveAuthAdapter(): Promise<AuthAdapter> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const database = (env as unknown as { DB?: AuthDatabase }).DB;
    if (database) {
      for (const statement of AUTH_SCHEMA_STATEMENTS) {
        await database.prepare(statement).run();
      }
      return d1Adapter(database);
    }
  } catch {
    // No Cloudflare context on this host; fall through to Postgres.
  }
  return postgresAdapter();
}

/**
 * The auth instance for this isolate, built against whichever database the
 * host provides.
 *
 * Built on demand rather than at module scope because the binding is only
 * available inside a request, and cached because creating it is not free.
 */
export async function getAuth() {
  if (authInstance) return authInstance;
  authInstance = createAuth(await resolveAuthAdapter());
  return authInstance;
}
