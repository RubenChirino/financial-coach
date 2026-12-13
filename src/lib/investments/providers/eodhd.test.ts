import { describe, expect, it } from "vitest";
import { EodhdProvider, parseSplitRatio } from "./eodhd";
import { ProviderError } from "./http";
import { Throttle } from "./throttle";

// Synthetic payloads in EODHD's documented shapes (real EODHD data can't be
// redistributed in this repository).
// Short on purpose: gitleaks flags longer key-like literals, even fake ones.
const KEY = "fake-key";

function provider(handler: (url: URL) => Response): { p: EodhdProvider; urls: URL[] } {
  const urls: URL[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    urls.push(url);
    return handler(url);
  }) as typeof fetch;
  const throttle = new Throttle(0, Number.POSITIVE_INFINITY, Date.now, async () => {});
  return { p: new EodhdProvider(KEY, { fetchImpl, throttle }), urls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("EodhdProvider", () => {
  it("reads today's usage from /user and keeps only the counters", async () => {
    const { p, urls } = provider(() =>
      json({
        name: "someone",
        email: "someone@example.com",
        apiRequests: 17,
        apiRequestsDate: "2026-12-12",
        dailyRateLimit: 20,
        extraLimit: 0,
      }),
    );
    const usage = await p.usage();
    expect(usage).toEqual({ used: 17, dailyLimit: 20, extra: 0, day: "2026-12-12" });
    expect(urls[0]?.pathname).toBe("/api/user");
  });

  it.each([undefined, null, "", "n/a", -1])(
    "takes a usage counter of %j as unknown, not as zero",
    async (apiRequests) => {
      const { p } = provider(() => json({ apiRequests, dailyRateLimit: "20" }));
      expect(await p.usage()).toEqual({ used: null, dailyLimit: 20, extra: 0, day: null });
    },
  );

  it.each([0, "0"])("keeps a counter that says %j", async (apiRequests) => {
    const { p } = provider(() => json({ apiRequests, dailyRateLimit: 20 }));
    expect((await p.usage())?.used).toBe(0);
  });

  it("answers null usage when /user has no daily limit", async () => {
    const { p } = provider(() => json({ apiRequests: 3 }));
    expect(await p.usage()).toBeNull();
  });

  it("parses daily bars, drops malformed rows and ignores adjusted_close", async () => {
    const { p, urls } = provider(() =>
      json([
        {
          date: "2026-01-06",
          open: 10,
          high: 11,
          low: 9.5,
          close: 10.5,
          adjusted_close: 5.2,
          volume: 1000,
        },
        {
          date: "2026-01-05",
          open: 9,
          high: 10,
          low: 8.8,
          close: 9.9,
          adjusted_close: 4.9,
          volume: 900,
        },
        { date: "not-a-day", open: 1, high: 1, low: 1, close: 1, volume: 1 },
        { date: "2026-01-07", open: "NA", high: null, low: null, close: "NA", volume: 0 },
      ]),
    );
    const bars = await p.dailyBars("VWCE.XETRA", "2026-01-01", "2026-01-31");
    expect(bars.map((b) => [b.day, b.close])).toEqual([
      ["2026-01-05", 9.9],
      ["2026-01-06", 10.5],
    ]);
    const url = urls[0];
    expect(url?.pathname).toBe("/api/eod/VWCE.XETRA");
    expect(url?.searchParams.get("from")).toBe("2026-01-01");
    expect(url?.searchParams.get("api_token")).toBe(KEY);
  });

  it("reads one quote object, or an array when batching with s=", async () => {
    const { p, urls } = provider((url) =>
      url.searchParams.get("s")
        ? json([
            { code: "AAPL.US", timestamp: 1_790_000_000, close: 200.5, previousClose: 199 },
            { code: "MSFT.US", timestamp: "NA", close: "NA", previousClose: "NA" },
          ])
        : json({ code: "SAP.XETRA", timestamp: 1_790_000_000, close: 180, previousClose: "NA" }),
    );
    const one = await p.quotes(["sap.xetra"]);
    expect(one.get("SAP.XETRA")).toEqual({
      symbol: "SAP.XETRA",
      price: 180,
      at: 1_790_000_000_000,
      previousClose: null,
    });
    const many = await p.quotes(["AAPL.US", "MSFT.US"]);
    expect([...many.keys()]).toEqual(["AAPL.US"]);
    expect(urls[1]?.searchParams.get("s")).toBe("MSFT.US");
  });

  it("parses split ratios and unadjusted dividends", async () => {
    const { p } = provider((url) =>
      url.pathname.startsWith("/api/splits")
        ? json([
            { date: "2020-08-31", split: "4.000000/1.000000" },
            { date: "2021-01-01", split: "x" },
          ])
        : json([
            {
              date: "2024-02-09",
              value: 0.06,
              unadjustedValue: 0.24,
              currency: "USD",
              paymentDate: "2024-02-15",
            },
            { date: "2024-05-10", value: 0, unadjustedValue: 0, currency: "USD" },
          ]),
    );
    expect(await p.splits("AAPL.US")).toEqual([
      { exDate: "2020-08-31", numerator: 4, denominator: 1 },
    ]);
    expect(await p.dividends("AAPL.US")).toEqual([
      { exDate: "2024-02-09", amountPerUnit: 0.24, currency: "USD", payDate: "2024-02-15" },
    ]);
  });

  it("maps search results to symbols", async () => {
    const { p } = provider(() =>
      json([
        {
          Code: "VWCE",
          Exchange: "XETRA",
          Name: "Vanguard FTSE All-World",
          Type: "ETF",
          Country: "Germany",
          Currency: "EUR",
          ISIN: "IE00BK5BQT80",
        },
        { Code: "BAD/../X", Exchange: "US", Name: "x", Type: "ETF" },
      ]),
    );
    const out = await p.search("vanguard all world");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ symbol: "VWCE.XETRA", isin: "IE00BK5BQT80", type: "ETF" });
    expect(await p.search("x")).toEqual([]);
  });

  it("refuses symbols that could reach another path, before any request", async () => {
    const { p, urls } = provider(() => json([]));
    await expect(p.dailyBars("../v7/finance/quote", "2026-01-01")).rejects.toMatchObject({
      code: "blocked",
    });
    await expect(p.dailyBars("AAPL", "2026-01-01")).rejects.toBeInstanceOf(ProviderError);
    expect(urls).toHaveLength(0);
  });

  it("maps refusals to typed errors that never contain the key", async () => {
    for (const [status, code] of [
      [401, "unauthorized"],
      [402, "rate_limited"],
      [404, "not_found"],
    ] as const) {
      const { p } = provider(() => new Response("Forbidden", { status }));
      const err = await p.dailyBars("AAPL.US", "2026-01-01").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ProviderError);
      expect((err as ProviderError).code).toBe(code);
      expect((err as ProviderError).message).not.toContain(KEY);
    }
  });

  it("requires a key", () => {
    expect(() => new EodhdProvider("  ")).toThrow(ProviderError);
  });
});

describe("parseSplitRatio", () => {
  it("accepts forward and reverse splits and rejects no-ops", () => {
    expect(parseSplitRatio("10.000000/1.000000")).toEqual({ numerator: 10, denominator: 1 });
    expect(parseSplitRatio("1/20")).toEqual({ numerator: 1, denominator: 20 });
    expect(parseSplitRatio("1/1")).toBeNull();
    expect(parseSplitRatio("0/1")).toBeNull();
  });
});
