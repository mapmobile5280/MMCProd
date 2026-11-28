import { afterAll, describe, expect, test } from "bun:test";
import {
  clearedTechSessionCookie,
  readTechCookie,
  techSessionCookie,
} from "../src/lib/tech-cookie";
import {
  createTechSessionToken,
  isTechSessionCurrent,
  verifyTechSessionToken,
} from "../src/lib/tech-session";
import { decideTechGate } from "../src/lib/tech-gate";
import { isMutatingMethod, isSameOrigin } from "../src/lib/request-guard";

process.env.TECH_SESSION_SECRET = "test-secret-do-not-use";

const env = process.env as Record<string, string | undefined>;
const originalNodeEnv = env.NODE_ENV;

afterAll(() => {
  env.NODE_ENV = originalNodeEnv;
});

function cookieRequest(cookie: string) {
  return new Request("https://mapmobile.test/api/tech/deployments", {
    headers: { cookie },
  });
}

describe("proxy gate", () => {
  test("an anonymous hub page redirects to the login page", () => {
    const decision = decideTechGate({
      pathname: "/technician/deployments",
      hasHubSession: false,
      hasBearerToken: false,
    });
    expect(decision).toEqual({ kind: "redirect", to: "/technician" });
  });

  test("an anonymous staff API answers 401 rather than redirecting", () => {
    for (const pathname of [
      "/api/tech/deployments",
      "/api/tech/jobs/abc/accept",
      "/api/admin/staff/arrive-job",
    ]) {
      const decision = decideTechGate({ pathname, hasHubSession: false, hasBearerToken: false });
      expect(decision).toEqual({ kind: "unauthorized" });
    }
  });

  test("a valid hub session or a bearer token passes the gate", () => {
    expect(
      decideTechGate({ pathname: "/technician/deployments", hasHubSession: true, hasBearerToken: false })
    ).toEqual({ kind: "pass" });
    expect(
      decideTechGate({ pathname: "/api/tech/deployments", hasHubSession: false, hasBearerToken: true })
    ).toEqual({ kind: "pass" });
  });

  test("the login page stays reachable and customer pages are untouched", () => {
    expect(
      decideTechGate({ pathname: "/technician", hasHubSession: false, hasBearerToken: false })
    ).toEqual({ kind: "pass" });
    expect(
      decideTechGate({ pathname: "/t/some-token", hasHubSession: false, hasBearerToken: false })
    ).toEqual({ kind: "pass" });
    expect(
      decideTechGate({ pathname: "/installations", hasHubSession: false, hasBearerToken: false })
    ).toEqual({ kind: "pass" });
  });
});

describe("hub session cookie", () => {
  test("is HttpOnly, host-only and SameSite=Lax", () => {
    const cookie = techSessionCookie("token-value", Date.now() + 60_000);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toContain("Domain=");
  });

  test("uses the __Host- prefix and Secure in production", () => {
    env.NODE_ENV = "production";
    const cookie = techSessionCookie("token-value", Date.now() + 60_000);
    expect(cookie.startsWith("__Host-tech_session=")).toBe(true);
    expect(cookie).toContain("Secure");

    env.NODE_ENV = "development";
    const dev = techSessionCookie("token-value", Date.now() + 60_000);
    expect(dev.startsWith("tech_session=")).toBe(true);
    expect(dev).not.toContain("Secure");
  });

  test("sign-out expires the cookie immediately", () => {
    env.NODE_ENV = "production";
    expect(clearedTechSessionCookie()).toContain("Max-Age=0");
  });

  test("reads either the prefixed or the plain cookie name", () => {
    expect(readTechCookie(cookieRequest("__Host-tech_session=abc.def"))).toBe("abc.def");
    expect(readTechCookie(cookieRequest("other=1; tech_session=xyz"))).toBe("xyz");
    expect(readTechCookie(cookieRequest("other=1"))).toBeNull();
    expect(readTechCookie(new Request("https://mapmobile.test/"))).toBeNull();
  });
});

describe("cookie login round trip", () => {
  test("a minted token verifies and carries the version that issued it", () => {
    const minted = createTechSessionToken({
      sub: "2b5795bb-f4ce-4606-bfdd-010633de11a8",
      role: "technician",
      mapId: "251337",
      ver: 7,
    });
    expect(minted).not.toBeNull();

    const payload = verifyTechSessionToken(minted!.token);
    expect(payload?.sub).toBe("2b5795bb-f4ce-4606-bfdd-010633de11a8");
    expect(payload?.ver).toBe(7);
  });

  test("a tampered token is rejected", () => {
    const minted = createTechSessionToken({
      sub: "tech-1",
      role: "technician",
      mapId: "100",
      ver: 0,
    })!;
    const [body, signature] = minted.token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ sub: "someone-else", role: "admin", mapId: "1", ver: 0, exp: Date.now() + 60_000 })
    ).toString("base64url");
    expect(verifyTechSessionToken(`${forged}.${signature}`)).toBeNull();
    expect(verifyTechSessionToken(body)).toBeNull();
    expect(verifyTechSessionToken("")).toBeNull();
  });
});

describe("session_version revocation", () => {
  const payload = { ver: 3 };

  test("a matching version keeps the session alive", () => {
    expect(isTechSessionCurrent({ session_version: 3, role: "technician" }, payload)).toBe(true);
  });

  test("bumping the counter revokes every outstanding token", () => {
    expect(isTechSessionCurrent({ session_version: 4, role: "technician" }, payload)).toBe(false);
  });

  test("removed staff and missing profiles fail closed", () => {
    expect(
      isTechSessionCurrent(
        { session_version: 3, role: "technician", staff_removed_at: "2026-11-01T00:00:00Z" },
        payload
      )
    ).toBe(false);
    expect(isTechSessionCurrent(null, payload)).toBe(false);
    expect(isTechSessionCurrent({ session_version: 3, role: "customer" }, payload)).toBe(false);
  });
});

describe("foreign-origin protection", () => {
  function request(headers: Record<string, string>) {
    return new Request("https://mapmobile.freebuff.page/api/tech/deployments", { headers });
  }

  test("a cross-site Origin is rejected", () => {
    expect(isSameOrigin(request({ origin: "https://evil.example", host: "mapmobile.freebuff.page" }))).toBe(false);
    expect(isSameOrigin(request({ origin: "null", host: "mapmobile.freebuff.page" }))).toBe(false);
  });

  test("the site's own Origin is accepted", () => {
    expect(isSameOrigin(request({ origin: "https://mapmobile.freebuff.page", host: "mapmobile.freebuff.page" }))).toBe(true);
    // Behind the preview proxy the forwarded host is the public one.
    expect(
      isSameOrigin(
        request({
          origin: "https://pv-example.freebuff.site",
          host: "internal:3001",
          "x-forwarded-host": "pv-example.freebuff.site",
        })
      )
    ).toBe(true);
  });

  test("only state-changing methods need the check", () => {
    expect(isMutatingMethod("POST")).toBe(true);
    expect(isMutatingMethod("delete")).toBe(true);
    expect(isMutatingMethod("GET")).toBe(false);
    expect(isMutatingMethod("HEAD")).toBe(false);
  });
});
