import { describe, expect, it } from "vitest";
import { ensureSameOrigin } from "./csrf";

/**
 * Build a fake Request: undici's `new Request` strips "forbidden" headers
 * like Origin/Referer when set programmatically, which would defeat these
 * tests. We construct a minimal stand-in that exposes the same `headers.get`
 * surface our function actually uses.
 */
function makeReq(headers: Record<string, string>, url = "https://app.local/api/x"): Request {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    url,
    headers: {
      get(name: string) {
        return lower[name.toLowerCase()] ?? null;
      },
    },
  } as unknown as Request;
}

describe("ensureSameOrigin", () => {
  it("accepts a same-origin request with matching Origin", () => {
    const req = makeReq({ origin: "https://app.local" });
    expect(ensureSameOrigin(req)).toBe(true);
  });

  it("rejects a cross-origin Origin", () => {
    const req = makeReq({ origin: "https://evil.example" });
    expect(ensureSameOrigin(req)).toBe(false);
  });

  it("rejects when Sec-Fetch-Site is cross-site even with valid Origin", () => {
    const req = makeReq({
      origin: "https://app.local",
      "sec-fetch-site": "cross-site",
    });
    expect(ensureSameOrigin(req)).toBe(false);
  });

  it("accepts when Sec-Fetch-Site is same-origin", () => {
    const req = makeReq({
      origin: "https://app.local",
      "sec-fetch-site": "same-origin",
    });
    expect(ensureSameOrigin(req)).toBe(true);
  });

  it("falls back to Referer when Origin is missing", () => {
    const req = makeReq({ referer: "https://app.local/some/page" });
    expect(ensureSameOrigin(req)).toBe(true);
  });

  it("rejects a cross-origin Referer", () => {
    const req = makeReq({ referer: "https://evil.example/landing" });
    expect(ensureSameOrigin(req)).toBe(false);
  });

  it("rejects when no Origin, no Referer, no Sec-Fetch-Site (curl-like)", () => {
    const req = makeReq({});
    expect(ensureSameOrigin(req)).toBe(false);
  });

  it("accepts a top-level navigation (sec-fetch-site=none) with same-origin Origin", () => {
    const req = makeReq({
      origin: "https://app.local",
      "sec-fetch-site": "none",
    });
    expect(ensureSameOrigin(req)).toBe(true);
  });

  it("rejects a malformed Origin header", () => {
    const req = makeReq({ origin: "not-a-url" });
    expect(ensureSameOrigin(req)).toBe(false);
  });

  it("rejects unknown Sec-Fetch-Site values", () => {
    const req = makeReq({
      origin: "https://app.local",
      "sec-fetch-site": "weird",
    });
    expect(ensureSameOrigin(req)).toBe(false);
  });

  it("accepts a same-origin navigation without Origin or Referer (no-referrer policy)", () => {
    expect(ensureSameOrigin(makeReq({ "sec-fetch-site": "same-origin" }))).toBe(true);
  });

  it("accepts a typed URL or bookmark (sec-fetch-site=none) without Origin or Referer", () => {
    expect(ensureSameOrigin(makeReq({ "sec-fetch-site": "none" }))).toBe(true);
  });

  it("rejects same-site without Origin or Referer (a sibling subdomain)", () => {
    expect(ensureSameOrigin(makeReq({ "sec-fetch-site": "same-site" }))).toBe(false);
  });

  it("rejects a mismatched Origin even when Sec-Fetch-Site says same-origin", () => {
    const req = makeReq({ origin: "https://evil.example", "sec-fetch-site": "same-origin" });
    expect(ensureSameOrigin(req)).toBe(false);
  });

  describe("host the request was sent to", () => {
    it("treats an explicit default port in Host as the same origin", () => {
      expect(
        ensureSameOrigin(makeReq({ host: "app.local:443", origin: "https://app.local" })),
      ).toBe(true);
      expect(ensureSameOrigin(makeReq({ host: "app.local:80", origin: "http://app.local" }))).toBe(
        true,
      );
      expect(
        ensureSameOrigin(makeReq({ host: "app.local:443", referer: "https://app.local/settings" })),
      ).toBe(true);
    });

    it("still rejects a port that differs, or a default port of the other scheme", () => {
      expect(
        ensureSameOrigin(makeReq({ host: "app.local:8443", origin: "https://app.local" })),
      ).toBe(false);
      expect(ensureSameOrigin(makeReq({ host: "app.local:443", origin: "http://app.local" }))).toBe(
        false,
      );
      expect(
        ensureSameOrigin(makeReq({ host: "app.local", origin: "https://app.local:8443" })),
      ).toBe(false);
    });

    // `next dev -H 0.0.0.0` (the dev container) gives every request this URL.
    const boundUrl = "http://0.0.0.0:3000/api/backup";

    it("compares with the Host header, not the server's bind address", () => {
      const req = makeReq(
        {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          "sec-fetch-site": "same-origin",
        },
        boundUrl,
      );
      expect(ensureSameOrigin(req)).toBe(true);
    });

    it("still rejects a cross-origin Origin when Host is set", () => {
      const req = makeReq({ host: "localhost:3000", origin: "http://evil.example" }, boundUrl);
      expect(ensureSameOrigin(req)).toBe(false);
    });

    it("rejects an Origin that matches only the bind address", () => {
      const req = makeReq({ host: "localhost:3000", origin: "http://0.0.0.0:3000" }, boundUrl);
      expect(ensureSameOrigin(req)).toBe(false);
    });

    it("uses the first X-Forwarded-Host behind a proxy", () => {
      const req = makeReq({
        host: "internal:3000",
        "x-forwarded-host": "coach.example.com, internal",
        referer: "https://coach.example.com/settings",
      });
      expect(ensureSameOrigin(req)).toBe(true);
    });

    it("compares hostnames case-insensitively, keeping the port", () => {
      const upper = makeReq({
        host: "APP.LOCAL",
        origin: "https://app.local",
        "sec-fetch-site": "same-origin",
      });
      expect(ensureSameOrigin(upper)).toBe(true);
      const forwarded = makeReq({
        host: "internal:3000",
        "x-forwarded-host": "Coach.Example.com",
        origin: "https://coach.example.com",
      });
      expect(ensureSameOrigin(forwarded)).toBe(true);
      const otherPort = makeReq({ host: "APP.LOCAL:8443", origin: "https://app.local" });
      expect(ensureSameOrigin(otherPort)).toBe(false);
    });
  });
});
