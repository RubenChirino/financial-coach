import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PERSON_HEADER, SESSION_COOKIE } from "@/lib/auth/constants";
import { proxy } from "./proxy";

const nonceIn = (csp: string | null) => csp?.match(/'nonce-([^']+)'/)?.[1];

describe("proxy CSP nonce", () => {
  it("hands the render the same nonce the browser's CSP allows", () => {
    const req = new NextRequest("http://localhost/transactions", {
      headers: { cookie: `${SESSION_COOKIE}=x` },
    });
    const res = proxy(req);

    const csp = res.headers.get("content-security-policy");
    const nonce = nonceIn(csp);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    // Request-header overrides are how a proxy reaches the render: Next reads
    // the nonce from the request's CSP, server components from `x-nonce`.
    expect(res.headers.get("x-middleware-override-headers")?.split(",")).toEqual(
      expect.arrayContaining(["x-nonce", "content-security-policy"]),
    );
    expect(res.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    expect(nonceIn(res.headers.get("x-middleware-request-content-security-policy"))).toBe(nonce);
    // Not echoed to the browser as a response header.
    expect(res.headers.get("x-nonce")).toBeNull();
  });

  it("uses a fresh nonce per request, and keeps the CSP on redirects", () => {
    const a = nonceIn(
      proxy(new NextRequest("http://localhost/lock")).headers.get("content-security-policy"),
    );
    const b = nonceIn(
      proxy(new NextRequest("http://localhost/lock")).headers.get("content-security-policy"),
    );
    expect(a).not.toBe(b);

    const redirect = proxy(new NextRequest("http://localhost/transactions"));
    expect(redirect.headers.get("location")).toContain("/lock?from=%2Ftransactions");
    expect(redirect.headers.get("content-security-policy")).toContain("script-src");
  });
});

describe("proxy CSP connect-src", () => {
  afterEach(() => vi.unstubAllEnvs());

  const connectSrc = (nodeEnv: string, authMode: string) => {
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.stubEnv("AUTH_MODE", authMode);
    const csp = proxy(new NextRequest("http://localhost/lock")).headers.get(
      "content-security-policy",
    );
    const directive = csp?.split("; ").find((d) => d.startsWith("connect-src "));
    return directive?.split(" ").slice(1) ?? [];
  };

  it("has no scheme-only source in production, which would allow any host", () => {
    for (const mode of ["local", "oauth"]) {
      const sources = connectSrc("production", mode);
      expect(sources, mode).toContain("'self'");
      expect(
        sources.filter((s) => /^[a-z][a-z0-9+.-]*:$/i.test(s)),
        mode,
      ).toEqual([]);
    }
  });

  it("allows the hot-reload socket in development", () => {
    expect(connectSrc("development", "local")).toEqual(expect.arrayContaining(["ws:", "wss:"]));
  });
});

describe("proxy auth gate", () => {
  it("serves static assets without a session, and gates app routes", () => {
    for (const path of ["/icons/icon-192.png", "/manifest.json", "/sw.js", "/offline.html"]) {
      expect(
        proxy(new NextRequest(`http://localhost${path}`)).headers.get("location"),
        path,
      ).toBeNull();
    }
    expect(proxy(new NextRequest("http://localhost/goals")).headers.get("location")).toContain(
      "/lock?from=%2Fgoals",
    );
  });
});

describe("proxy person check", () => {
  afterEach(() => vi.unstubAllEnvs());

  const post = (path: string, headers: Record<string, string> = {}) =>
    proxy(
      new NextRequest(`http://localhost${path}`, {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE}=x`, ...headers },
      }),
    );

  it("sends a write that doesn't name its page's person to the lock screen", () => {
    for (const path of ["/settings", "/api/advisor/chat", "/api/backup/restore"]) {
      const res = post(path, { "next-action": "abc" });
      expect(res.status, path).toBe(303);
      expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/lock");
      expect(res.headers.get("content-security-policy")).toContain("script-src");
    }
  });

  it("lets through a write that does, and every read", () => {
    expect(post("/settings", { [PERSON_HEADER]: "3" }).headers.get("location")).toBeNull();
    const read = new NextRequest("http://localhost/settings", {
      headers: { cookie: `${SESSION_COOKIE}=x` },
    });
    expect(proxy(read).headers.get("location")).toBeNull();
  });

  it("leaves alone the pages about no one, and OAuth mode", () => {
    expect(post("/lock").headers.get("location")).toBeNull();
    expect(post("/lock/choose-pin").headers.get("location")).toBeNull();
    expect(post("/onboarding").headers.get("location")).toBeNull();
    vi.stubEnv("AUTH_MODE", "oauth");
    expect(post("/settings").headers.get("location")).toBeNull();
  });
});
