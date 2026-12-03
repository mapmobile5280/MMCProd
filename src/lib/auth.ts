import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import * as schema from "./auth-schema-sqlite";
import { Resend } from "resend";

/** D1's HTTP binding, which is what a Worker can hold between requests. */
type AuthDatabase = Parameters<typeof drizzle>[0] & {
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

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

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

function createAuth(database: AuthDatabase) {
  return betterAuth({
    database: drizzleAdapter(drizzle(database, { schema }), {
        provider: "sqlite",
        schema,
    }),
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
            if (!resend) {
                console.error("Resend API key missing. Cannot send verification email.");
                return;
            }
            await resend.emails.send({
                from: "MAPmobile Co <onboarding@resend.dev>",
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
            if (!resend) {
                console.error("Resend API key missing. Cannot send reset password email.");
                return;
            }
            await resend.emails.send({
                from: "MAPmobile Co <onboarding@resend.dev>",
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
    trustedOrigins: ["*"],
  });
}

let authInstance: ReturnType<typeof createAuth> | null = null;

/**
 * The auth instance for this isolate, built against the D1 binding.
 *
 * Built on demand rather than at module scope because the binding is only
 * available inside a request, and cached because creating it is not free.
 */
export async function getAuth() {
  if (authInstance) return authInstance;
  const { env } = await getCloudflareContext({ async: true });
  const database = (env as unknown as { DB?: AuthDatabase }).DB;
  if (!database) throw new Error("The auth database binding (DB) is missing");
  for (const statement of AUTH_SCHEMA_STATEMENTS) {
    await database.prepare(statement).run();
  }
  authInstance = createAuth(database);
  return authInstance;
}
