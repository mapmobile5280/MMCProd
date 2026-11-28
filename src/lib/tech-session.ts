import { createHmac, timingSafeEqual } from "crypto";

export interface TechSessionPayload {
  sub: string;
  role: "admin" | "technician";
  mapId: string;
  exp: number;
  /**
   * Mirrors `profiles.session_version` at issue time. Bumping the column
   * invalidates every token carrying the old value, which is how a hub session
   * is revoked without a session table.
   */
  ver: number;
}

const SESSION_TTL_MS = 10 * 60 * 60 * 1000;

function signingSecret(): string | null {
  return (
    process.env.TECH_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    null
  );
}

/**
 * Signs a short-lived technician hub session. The hub still supports Supabase
 * logins, but map-ID technicians do not have a Supabase session, so their API
 * calls use this signed token instead of trusting ids from the browser.
 */
export function createTechSessionToken(
  payload: Omit<TechSessionPayload, "exp">
): { token: string; expiresAt: number } | null {
  const secret = signingSecret();
  if (!secret) return null;

  const expiresAt = Date.now() + SESSION_TTL_MS;
  const encoded = Buffer.from(
    JSON.stringify({ ...payload, exp: expiresAt })
  ).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");

  return { token: `${encoded}.${signature}`, expiresAt };
}

export function verifyTechSessionToken(
  token: string | null | undefined
): TechSessionPayload | null {
  if (!token) return null;
  const secret = signingSecret();
  if (!secret) return null;

  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;

  const expected = createHmac("sha256", secret).update(encoded).digest("base64url");
  const received = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    received.length !== expectedBuffer.length ||
    !timingSafeEqual(received, expectedBuffer)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as TechSessionPayload;
    if (
      !payload?.sub ||
      (payload.role !== "admin" && payload.role !== "technician") ||
      !payload.exp ||
      payload.exp <= Date.now()
    ) {
      return null;
    }
    return { ...payload, ver: Number(payload.ver ?? 0) };
  } catch {
    return null;
  }
}
