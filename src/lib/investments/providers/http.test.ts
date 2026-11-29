import { describe, expect, it } from "vitest";
import { errorForStatus, fetchText, ProviderError, redact } from "./http";

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function fakeFetch(handler: Handler): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init)) as typeof fetch;
}

async function rejection(p: Promise<unknown>): Promise<ProviderError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ProviderError) return err;
    throw err;
  }
  throw new Error("expected a rejection");
}

describe("redact", () => {
  it("removes token query parameters and known secrets", () => {
    const out = redact(
      "GET https://eodhd.com/api/eod/X.US?fmt=json&api_token=abc123secret failed (abc123secret)",
      ["abc123secret"],
    );
    expect(out).not.toContain("abc123secret");
    expect(out).toContain("api_token=REDACTED");
  });
});

describe("fetchText", () => {
  it("refuses hosts off the allowlist and non-https URLs without fetching", async () => {
    let calls = 0;
    const f = fakeFetch(() => {
      calls++;
      return new Response("x");
    });
    expect((await rejection(fetchText("https://evil.example/x", { fetchImpl: f }))).code).toBe(
      "blocked",
    );
    expect((await rejection(fetchText("http://eodhd.com/api", { fetchImpl: f }))).code).toBe(
      "blocked",
    );
    expect(calls).toBe(0);
  });

  it("follows a redirect within the allowlist and refuses one that leaves it", async () => {
    const ok = fakeFetch((url) =>
      url.includes("/start")
        ? new Response(null, { status: 302, headers: { location: "/end" } })
        : new Response("done"),
    );
    expect((await fetchText("https://eodhd.com/start", { fetchImpl: ok })).text).toBe("done");

    const off = fakeFetch(
      () => new Response(null, { status: 301, headers: { location: "https://evil.example/" } }),
    );
    expect((await rejection(fetchText("https://eodhd.com/start", { fetchImpl: off }))).code).toBe(
      "blocked",
    );
  });

  it("caps the response size", async () => {
    const big = fakeFetch(() => new Response("x".repeat(2000)));
    const err = await rejection(
      fetchText("https://eodhd.com/x", { fetchImpl: big, maxBytes: 1000 }),
    );
    expect(err.code).toBe("blocked");
  });

  it("turns network failures into `unavailable` without leaking the key", async () => {
    const boom = fakeFetch(() => {
      throw new TypeError("connect ECONNREFUSED https://eodhd.com/api?api_token=topsecret");
    });
    const err = await rejection(
      fetchText("https://eodhd.com/api?api_token=topsecret", {
        fetchImpl: boom,
        secrets: ["topsecret"],
      }),
    );
    expect(err.code).toBe("unavailable");
    expect(err.message).not.toContain("topsecret");
  });
});

describe("errorForStatus", () => {
  it("maps provider statuses to typed codes", () => {
    expect(errorForStatus("P", 200)).toBeNull();
    expect(errorForStatus("P", 401)?.code).toBe("unauthorized");
    expect(errorForStatus("P", 403)?.code).toBe("unauthorized");
    expect(errorForStatus("P", 402)?.code).toBe("rate_limited");
    expect(errorForStatus("P", 404)?.code).toBe("not_found");
    expect(errorForStatus("P", 503)?.code).toBe("unavailable");
    const limited = errorForStatus("P", 429, "7");
    expect(limited?.code).toBe("rate_limited");
    expect(limited?.retryAfterMs).toBe(7000);
  });
});
