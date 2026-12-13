import { z } from "zod";
import type { MacroSnapshot } from "./macro/lines";
import { SLEEVES, type Sleeve } from "./types";

/**
 * Capital market assumptions: what projections expect each sleeve to do over
 * the long run. Client-safe and pure.
 *
 * For a euro investor the expected returns are built from today's rates
 * (`liveReturns`): cash earns the overnight rate, bonds the government yield at
 * their duration, equities the 10-year yield plus a fixed premium, gold
 * expected inflation. Without current rates, or in another currency, a sleeve
 * keeps its default: round, deliberately cautious numbers chosen for this app,
 * not taken from any provider's published assumptions. Neither is a forecast.
 * Trailing returns are never used: recent winners would make every projection
 * look rosy. Volatilities and correlations are always the defaults. The user
 * can override each sleeve (`invest_settings.cma_json`) and the inflation rate.
 */

export interface SleeveAssumption {
  /** Expected arithmetic annual return, nominal, in bps. */
  returnBps: number;
  /** Annual volatility (standard deviation of returns), in bps. */
  volBps: number;
}

export interface Cma {
  sleeves: Record<Sleeve, SleeveAssumption>;
  /** Correlation between two sleeves; symmetric, 1 on the diagonal. */
  correlation(a: Sleeve, b: Sleeve): number;
  inflationBps: number;
  /**
   * "custom" when any number came from the user's overrides, "live" when any
   * return came from today's rates, "default" otherwise.
   */
  source: "default" | "live" | "custom";
  /** The day of the rates used (YYYY-MM-DD), or when the numbers were last reviewed (YYYY-MM). */
  asOf: string;
  /** The day of the rates behind any return the user didn't set; null when none is live. */
  liveAsOf: string | null;
}

export const DEFAULT_CMA_AS_OF = "2026-11";
export const DEFAULT_INFLATION_BPS = 200;

export const DEFAULT_SLEEVE_ASSUMPTIONS: Readonly<Record<Sleeve, SleeveAssumption>> = {
  core_equity: { returnBps: 650, volBps: 1600 },
  satellite: { returnBps: 700, volBps: 2400 },
  fixed_income: { returnBps: 300, volBps: 500 },
  real_assets: { returnBps: 400, volBps: 1500 },
  cash: { returnBps: 200, volBps: 50 },
};

/** Expected return of equities over the 10-year government yield, in percentage points. */
export const EQUITY_PREMIUM_PP = 3.5;
/** The satellite keeps the defaults' distance from core equity. */
const SATELLITE_PREMIUM_PP =
  (DEFAULT_SLEEVE_ASSUMPTIONS.satellite.returnBps -
    DEFAULT_SLEEVE_ASSUMPTIONS.core_equity.returnBps) /
  100;
/** Share of a credit spread an investor keeps after defaults and downgrades. */
const SPREAD_KEPT = 0.5;

/** Approximate duration (years) and share in corporate credit, per bond exposure. */
export const BOND_PROFILES: Readonly<Record<string, { duration: number; credit: number }>> = {
  bond_global_agg_eur_h: { duration: 6.5, credit: 0.2 },
  bond_eur_gov: { duration: 7, credit: 0 },
  bond_eur_gov_short: { duration: 2, credit: 0 },
  bond_eur_corp: { duration: 4.5, credit: 1 },
  bond_eur_infl: { duration: 7.5, credit: 0 },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const toBps = (pp: number) => Math.round(pp * 100);

/**
 * What a euro bond fund's yield suggests it earns a year, in percent: the AAA
 * government yield at its duration, plus half the investment-grade spread on
 * its corporate part. The spread is the US one (the only free daily series),
 * and the government yield is the AAA curve even for funds that also hold
 * lower-rated countries. Null without today's curve or for another exposure.
 */
export function bondReturnPct(exposure: string, macro: MacroSnapshot): number | null {
  const profile = BOND_PROFILES[exposure];
  const y10 = macro.ea_aaa_10y?.value;
  if (!profile || y10 === undefined) return null;
  const y2 = macro.ea_aaa_2y?.value;
  // A straight line between 2 and 10 years, flat outside them.
  const at = clamp((profile.duration - 2) / 8, 0, 1);
  if (y2 === undefined && at < 1) return null;
  const base = (y2 ?? y10) + at * (y10 - (y2 ?? y10));
  return clamp(base + profile.credit * SPREAD_KEPT * (macro.us_ig_oas?.value ?? 0), 0, 10);
}

export interface LiveReturns {
  /** Expected nominal return per sleeve, in bps; a sleeve without current data is absent. */
  returnBps: Partial<Record<Sleeve, number>>;
  /** The oldest day among the rates used. */
  asOf: string;
}

/**
 * Expected returns from today's rates, for a euro investor. Null in another
 * home currency or without any current rate.
 */
export function liveReturns(macro: MacroSnapshot, home: string): LiveReturns | null {
  if (home.toUpperCase() !== "EUR") return null;
  const out: Partial<Record<Sleeve, number>> = {};
  const days: string[] = [];
  const use = (...ids: string[]) => {
    for (const id of ids) {
      const day = macro[id]?.day;
      if (day) days.push(day);
    }
  };
  if (macro.estr) {
    out.cash = toBps(clamp(macro.estr.value, 0, 8));
    use("estr");
  }
  const bonds = bondReturnPct("bond_global_agg_eur_h", macro);
  if (bonds !== null) {
    out.fixed_income = toBps(bonds);
    use("ea_aaa_2y", "ea_aaa_10y", "us_ig_oas");
  }
  if (macro.ea_aaa_10y) {
    const equity = clamp(macro.ea_aaa_10y.value + EQUITY_PREMIUM_PP, 3, 11);
    out.core_equity = toBps(equity);
    out.satellite = toBps(equity + SATELLITE_PREMIUM_PP);
    use("ea_aaa_10y");
  }
  if (macro.us_breakeven_10y) {
    out.real_assets = toBps(clamp(macro.us_breakeven_10y.value, 0, 6));
    use("us_breakeven_10y");
  }
  const asOf = days.sort()[0];
  return asOf ? { returnBps: out, asOf } : null;
}

/** Pairwise correlations; anything not listed is 0. */
const PAIRS: ReadonlyArray<[Sleeve, Sleeve, number]> = [
  ["core_equity", "satellite", 0.85],
  ["core_equity", "fixed_income", 0.1],
  ["core_equity", "real_assets", 0.1],
  ["satellite", "fixed_income", 0.05],
  ["satellite", "real_assets", 0.1],
  ["fixed_income", "real_assets", 0.2],
  ["fixed_income", "cash", 0.1],
];

function correlationOf(a: Sleeve, b: Sleeve): number {
  if (a === b) return 1;
  for (const [x, y, rho] of PAIRS) {
    if ((x === a && y === b) || (x === b && y === a)) return rho;
  }
  return 0;
}

const Assumption = z.object({
  returnBps: z.number().int().min(-2000).max(3000).optional(),
  volBps: z.number().int().min(0).max(8000).optional(),
});

/** The shape of `invest_settings.cma_json`. */
export const CmaOverrides = z.object({
  sleeves: z.partialRecord(z.enum(SLEEVES), Assumption).optional(),
  asOf: z.string().max(10).optional(),
});
export type CmaOverrides = z.infer<typeof CmaOverrides>;

function parseOverrides(json: string | null | undefined): CmaOverrides | null {
  if (!json) return null;
  try {
    const parsed = CmaOverrides.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The defaults with today's rates on top: what an empty override means. */
export function assumptionsWithout(
  live: LiveReturns | null,
): Readonly<Record<Sleeve, SleeveAssumption>> {
  const out = {} as Record<Sleeve, SleeveAssumption>;
  for (const s of SLEEVES) {
    const base = DEFAULT_SLEEVE_ASSUMPTIONS[s];
    out[s] = { returnBps: live?.returnBps[s] ?? base.returnBps, volBps: base.volBps };
  }
  return out;
}

/** The assumptions in force: today's rates over the defaults, the user's overrides on top. */
export function resolveCma(
  cmaJson?: string | null,
  inflationBps?: number | null,
  live: LiveReturns | null = null,
): Cma {
  const overrides = parseOverrides(cmaJson);
  let custom = false;
  let fromRates = false;
  const base = assumptionsWithout(live);
  const sleeves = {} as Record<Sleeve, SleeveAssumption>;
  for (const s of SLEEVES) {
    const o = overrides?.sleeves?.[s];
    if (o?.returnBps !== undefined || o?.volBps !== undefined) custom = true;
    if (o?.returnBps === undefined && live?.returnBps[s] !== undefined) fromRates = true;
    sleeves[s] = {
      returnBps: o?.returnBps ?? base[s].returnBps,
      volBps: o?.volBps ?? base[s].volBps,
    };
  }
  const inflation =
    inflationBps !== null && inflationBps !== undefined && inflationBps >= 0 && inflationBps <= 1500
      ? inflationBps
      : DEFAULT_INFLATION_BPS;
  if (inflation !== DEFAULT_INFLATION_BPS) custom = true;
  return {
    sleeves,
    correlation: correlationOf,
    inflationBps: inflation,
    source: custom ? "custom" : live ? "live" : "default",
    asOf: live?.asOf ?? (custom && overrides?.asOf ? overrides.asOf : DEFAULT_CMA_AS_OF),
    liveAsOf: fromRates && live ? live.asOf : null,
  };
}
