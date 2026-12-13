/**
 * The macro series the analysis reads. Client-safe and pure.
 *
 * Keys were checked against the live APIs on 2026-12-12. The ECB's euro-area
 * HICP series (`ICP/M.U2.N.000000.4.ANR`) ends at 2025-12 and nothing in that
 * dataflow has been updated since, so inflation comes from the US 10-year
 * breakeven instead. FRED's ICE BofA spreads are for personal use only and
 * keep three years of history; they are shown to the app's own user and never
 * redistributed (fixtures in this repository are synthetic).
 */

export type MacroSource = "ecb" | "fred";

export interface MacroSeries {
  id: string;
  source: MacroSource;
  /** ECB: `{flow}/{key}`; FRED: the series id. */
  key: string;
  frequency: "daily" | "monthly";
}

export const MACRO_SERIES: readonly MacroSeries[] = [
  { id: "ea_aaa_2y", source: "ecb", key: "YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_2Y", frequency: "daily" },
  {
    id: "ea_aaa_10y",
    source: "ecb",
    key: "YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y",
    frequency: "daily",
  },
  { id: "estr", source: "ecb", key: "EST/B.EU000A2X2A25.WT", frequency: "daily" },
  { id: "us_2y", source: "fred", key: "DGS2", frequency: "daily" },
  { id: "us_10y", source: "fred", key: "DGS10", frequency: "daily" },
  { id: "us_breakeven_10y", source: "fred", key: "T10YIE", frequency: "daily" },
  { id: "us_hy_oas", source: "fred", key: "BAMLH0A0HYM2", frequency: "daily" },
  { id: "us_ig_oas", source: "fred", key: "BAMLC0A0CM", frequency: "daily" },
];

export type MacroId = (typeof MACRO_SERIES)[number]["id"];

/** Days a value may be old and still describe today's market. */
export const MAX_AGE_DAYS: Readonly<Record<MacroSeries["frequency"], number>> = {
  daily: 10,
  monthly: 75,
};
