import { afterAll, describe, expect, test } from "bun:test";
import {
  createTechSessionToken,
  verifyTechSessionToken,
} from "../src/lib/tech-session";

const originalSecret = process.env.TECH_SESSION_SECRET;
process.env.TECH_SESSION_SECRET = "test-tech-session-secret";

afterAll(() => {
  if (originalSecret === undefined) {
    delete process.env.TECH_SESSION_SECRET;
  } else {
    process.env.TECH_SESSION_SECRET = originalSecret;
  }
});

describe("technician hub sessions", () => {
  test("signs and verifies a technician session", () => {
    const signed = createTechSessionToken({
      sub: "tech-123",
      role: "technician",
      mapId: "MAP123",
    });

    expect(signed).not.toBeNull();
    const payload = verifyTechSessionToken(signed.token);
    expect(payload?.sub).toBe("tech-123");
    expect(payload?.role).toBe("technician");
    expect(payload?.mapId).toBe("MAP123");
    expect(payload?.exp).toBe(signed.expiresAt);
  });

  test("rejects a tampered token", () => {
    const signed = createTechSessionToken({
      sub: "tech-123",
      role: "technician",
      mapId: "MAP123",
    });

    const [body, signature] = signed.token.split(".");
    const tampered = `${body}.${signature.slice(0, -1)}${signature.endsWith("a") ? "b" : "a"}`;
    expect(verifyTechSessionToken(tampered)).toBeNull();
  });

  test("rejects malformed tokens", () => {
    expect(verifyTechSessionToken("not-a-token")).toBeNull();
    expect(verifyTechSessionToken("")).toBeNull();
    expect(verifyTechSessionToken(null)).toBeNull();
  });
});
