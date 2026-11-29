import { describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));

const { buildFxTable, fxRate, loadFxTable, parseEcbCsv, syncFxRates } = await import("./fx");

const CSV = [
  "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,TITLE_COMPL",
  'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-11-17,1.1000,"ECB reference rate, US dollar/Euro, 2.15 pm"',
  'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-11-18,1.1100,"ECB reference rate, US dollar/Euro, 2.15 pm"',
  'EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,2026-11-17,0.8500,"ECB reference rate, UK pound/Euro"',
  "EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,2026-11-18,NaN,",
].join("\n");

describe("parseEcbCsv", () => {
  it("reads currency, day and rate, skipping bad values and quoted commas", () => {
    expect(parseEcbCsv(CSV)).toEqual([
      { quote: "USD", day: "2026-11-17", rate: 1.1 },
      { quote: "USD", day: "2026-11-18", rate: 1.11 },
      { quote: "GBP", day: "2026-11-17", rate: 0.85 },
    ]);
  });
});

describe("buildFxTable", () => {
  const table = buildFxTable(parseEcbCsv(CSV));

  it("converts EUR-based, inverse and cross rates", () => {
    expect(table.rate("EUR", "USD", "2026-11-18")?.rate).toBeCloseTo(1.11);
    expect(table.rate("USD", "EUR", "2026-11-18")?.rate).toBeCloseTo(1 / 1.11);
    expect(table.rate("USD", "GBP", "2026-11-17")?.rate).toBeCloseTo(0.85 / 1.1);
    expect(table.rate("eur", "EUR", "2026-01-01")?.rate).toBe(1);
  });

  it("takes the last rate on or before the day and flags stale ones", () => {
    const weekend = table.rate("EUR", "USD", "2026-11-21");
    expect(weekend).toEqual({ rate: 1.11, day: "2026-11-18", stale: false });
    expect(table.rate("EUR", "USD", "2026-12-31")?.stale).toBe(true);
    expect(table.rate("EUR", "USD", "2026-11-01")).toBeNull();
    expect(table.rate("EUR", "JPY", "2026-11-18")).toBeNull();
  });
});

describe("syncFxRates", () => {
  it("fetches full history once, then only new days, and serves stored lookups", async () => {
    const starts: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      expect(url.hostname).toBe("data-api.ecb.europa.eu");
      starts.push(url.searchParams.get("startPeriod") ?? "");
      return new Response(CSV, { status: 200 });
    }) as typeof fetch;

    await syncFxRates(["usd", "GBP", "EUR", "XXX"], { fetchImpl, today: "2026-11-18" });
    expect(starts[0]).toBe("2020-11-09");
    await syncFxRates(["USD", "GBP"], { fetchImpl, today: "2026-11-20" });
    expect(starts[1]).toBe("2026-11-18");

    expect((await fxRate("USD", "EUR", "2026-11-19"))?.rate).toBeCloseTo(1 / 1.11);
    const table = await loadFxTable(["USD", "GBP"], "2026-11-18");
    expect(table.rate("GBP", "USD", "2026-11-18")?.rate).toBeCloseTo(1.11 / 0.85);
  });
});
