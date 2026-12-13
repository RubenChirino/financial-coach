import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { fetchConceptFacts, fetchTickers } = await import("./edgar");

const userAgent = "Test Client test@example.com";
const answer = (fn: (url: string) => Response) =>
  vi.fn(async (input: RequestInfo | URL) => fn(String(input))) as unknown as typeof fetch &
    ReturnType<typeof vi.fn>;

describe("fetchTickers", () => {
  it("reads the SEC's ticker list", async () => {
    const fetchImpl = answer(() =>
      Response.json({ "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." } }),
    );
    expect((await fetchTickers({ userAgent, fetchImpl })).get("AAPL")).toBe(320193);
  });

  it("fails on a missing or empty list instead of reporting that nobody files", async () => {
    const missing = answer(() => new Response("", { status: 404 }));
    await expect(fetchTickers({ userAgent, fetchImpl: missing })).rejects.toMatchObject({
      code: "bad_response",
    });
    const empty = answer(() => Response.json({}));
    await expect(fetchTickers({ userAgent, fetchImpl: empty })).rejects.toMatchObject({
      code: "bad_response",
    });
  });

  it("never takes the contact to another host, not even an allowed one", async () => {
    const fetchImpl = answer(() => Response.redirect("https://news.google.com/x", 302));
    await expect(fetchTickers({ userAgent, fetchImpl })).rejects.toMatchObject({ code: "blocked" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("fetchConceptFacts", () => {
  it("treats a 404 as a concept the company doesn't report", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = answer(() => new Response("", { status: 404 }));
      const facts = fetchConceptFacts(320193, "2026-12-12", { userAgent, fetchImpl });
      await vi.runAllTimersAsync();
      expect(await facts).toEqual({ revenue: [], netIncome: [], eps: [], equity: [], debt: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("pacing", () => {
  it("spaces concurrent callers out instead of releasing them together", async () => {
    vi.useFakeTimers({ now: Date.parse("2030-01-01T00:00:00Z") });
    try {
      const at: number[] = [];
      const fetchImpl = answer(() => {
        at.push(Date.now());
        return Response.json({ "0": { cik_str: 1, ticker: "A" } });
      });
      const all = Promise.all([1, 2, 3, 4].map(() => fetchTickers({ userAgent, fetchImpl })));
      await vi.runAllTimersAsync();
      await all;
      expect(at.map((t) => t - (at[0] ?? 0))).toEqual([0, 250, 500, 750]);
    } finally {
      vi.useRealTimers();
    }
  });
});
