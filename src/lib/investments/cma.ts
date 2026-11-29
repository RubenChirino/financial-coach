import { z } from "zod";
import { SLEEVES, type Sleeve } from "./types";

/**
 * Capital market assumptions: what projections expect each sleeve to do over
 * the long run. Client-safe and pure.
 *
 * The defaults are round, deliberately cautious numbers for a euro investor,
 * chosen for this app; they are not a forecast and not taken from any
 * provider's published assumptions. Trailing returns are never used: recent
 * winners would make every projection look rosy. The user can override each
 * sleeve (`invest_settings.cma_json`) and the inflation rate.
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
  /** "default", or "custom" when any number came from the user's overrides. */
  source: "default" | "custom";
  /** When the numbers were last reviewed (YYYY-MM). */
  asOf: string;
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

/** The assumptions in force: defaults, with the user's overrides on top. */
export function resolveCma(cmaJson?: string | null, inflationBps?: number | null): Cma {
  const overrides = parseOverrides(cmaJson);
  let custom = false;
  const sleeves = {} as Record<Sleeve, SleeveAssumption>;
  for (const s of SLEEVES) {
    const base = DEFAULT_SLEEVE_ASSUMPTIONS[s];
    const o = overrides?.sleeves?.[s];
    if (o?.returnBps !== undefined || o?.volBps !== undefined) custom = true;
    sleeves[s] = {
      returnBps: o?.returnBps ?? base.returnBps,
      volBps: o?.volBps ?? base.volBps,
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
    source: custom ? "custom" : "default",
    asOf: custom && overrides?.asOf ? overrides.asOf : DEFAULT_CMA_AS_OF,
  };
}
