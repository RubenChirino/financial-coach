import { describe, expect, it } from "vitest";
import { normalizePeriod, parseFredJson, parseSdmxCsv } from "./fetch";
import { macroFacts, macroSnapshot } from "./lines";

// Synthetic values in the sources' documented shapes.
describe("parseSdmxCsv", () => {
  it("reads TIME_PERIOD and OBS_VALUE, monthly periods as the month's first day", () => {
    const csv = [
      "KEY,FREQ,REF_AREA,TIME_PERIOD,OBS_VALUE",
      "YC.B.U2.X,B,U2,2026-12-10,3.2",
      "YC.B.U2.X,B,U2,2026-12-09,3.25",
      "YC.B.U2.X,B,U2,2026-12-08,",
      "ICP.M.U2.X,M,U2,2026-11,2.1",
    ].join("\n");
    expect(parseSdmxCsv(csv)).toEqual([
      { day: "2026-11-01", value: 2.1 },
      { day: "2026-12-09", value: 3.25 },
      { day: "2026-12-10", value: 3.2 },
    ]);
  });

  it("refuses an answer without the expected columns", () => {
    expect(() => parseSdmxCsv("A,B\n1,2")).toThrow(/missing expected columns/);
  });
});

describe("parseFredJson", () => {
  it("drops the '.' FRED uses for a missing value", () => {
    const text = JSON.stringify({
      observations: [
        { date: "2026-12-10", value: "4.10" },
        { date: "2026-12-09", value: "." },
        { date: "2026-12-08", value: "4.05" },
      ],
    });
    expect(parseFredJson(text)).toEqual([
      { day: "2026-12-08", value: 4.05 },
      { day: "2026-12-10", value: 4.1 },
    ]);
  });

  it("refuses an answer without observations", () => {
    expect(() => parseFredJson("{}")).toThrow(/no observations/);
    expect(() => parseFredJson("<html>")).toThrow(/JSON/);
  });
});

describe("normalizePeriod", () => {
  it("accepts days and months only", () => {
    expect(normalizePeriod("2026-12-10")).toBe("2026-12-10");
    expect(normalizePeriod("2026-12")).toBe("2026-12-01");
    expect(normalizePeriod("2026-Q4")).toBeNull();
  });
});

describe("macroSnapshot and macroFacts", () => {
  const series = new Map([
    ["ea_aaa_2y", [{ day: "2026-12-10", value: 2.9 }]],
    [
      "ea_aaa_10y",
      [
        { day: "2026-11-05", value: 3.4 },
        { day: "2026-12-10", value: 3.2 },
      ],
    ],
    ["estr", [{ day: "2026-12-10", value: 2.44 }]],
    // A month older than a daily series may be: left out.
    ["us_10y", [{ day: "2026-11-01", value: 4.2 }]],
    ["us_breakeven_10y", [{ day: "2026-12-10", value: 2.3 }]],
    [
      "us_hy_oas",
      [
        { day: "2026-03-01", value: 4.0 },
        { day: "2026-12-10", value: 3.1 },
      ],
    ],
  ]);

  it("keeps current series with their month change and one-year range", () => {
    const s = macroSnapshot(series, "2026-12-12");
    expect(s.ea_aaa_10y).toMatchObject({ value: 3.2, monthAgo: 3.4, low1y: 3.2, high1y: 3.4 });
    expect(s.us_10y).toBeUndefined();
    expect(s.us_hy_oas).toMatchObject({ low1y: 3.1, high1y: 4.0 });
  });

  it("writes one line per topic, leaving out what's missing", () => {
    const facts = macroFacts(macroSnapshot(series, "2026-12-12"));
    const lines = facts.map((f) => f.text);
    expect(new Set(facts.map((f) => f.key)).size).toBe(facts.length);
    expect(lines).toEqual([
      "euro AAA government yields: 2y 2.90%, 10y 3.20%, 1m -0.20pp (10y−2y +0.30pp)",
      "€STR (euro overnight rate) 2.44%",
      "US 10y breakeven inflation 2.30%",
      "US high-yield credit spread 3.10pp (1y range 3.10–4.00)",
    ]);
  });
});
