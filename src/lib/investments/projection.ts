import type { Cma } from "./cma";
import type { SleeveWeights } from "./tiers";
import { BPS, SLEEVES } from "./types";

/**
 * Scenario projections for a portfolio, from capital market assumptions
 * (never from trailing returns). Client-safe and pure.
 *
 * Annual portfolio returns are modelled as lognormal, with the mean and
 * volatility the sleeve weights and correlations imply. A lump sum gets the
 * closed-form percentiles; with monthly contributions a seeded Monte Carlo
 * runs instead, so the same inputs always give the same numbers. The typical
 * worst fall always comes from the simulation, because it depends on the path.
 */

export interface Percentiles {
  p10: number;
  p50: number;
  p90: number;
}

export interface Projection {
  years: number;
  method: "closed_form" | "monte_carlo";
  /** Expected arithmetic annual return and volatility of the mix (fractions). */
  expectedReturn: number;
  volatility: number;
  /** Start plus every contribution, in cents. */
  contributedCents: number;
  /** Final value in cents: nominal, and in today's money. */
  nominal: Percentiles;
  real: Percentiles;
  /** Chance of ending below what was put in. */
  lossProbability: number;
  /** Chance of ending below what was put in, grown with inflation. */
  realLossProbability: number;
  /** Median over simulated paths of the largest peak-to-trough fall (0.18 = −18%). */
  typicalWorstDrawdown: number;
  /**
   * Year by year from today (year 0) to the horizon, for the fan chart. The
   * last entry's percentiles are `nominal` and `real`.
   */
  path: ProjectionYear[];
}

export interface ProjectionYear {
  year: number;
  /** Start plus contributions made by the end of this year. */
  contributedCents: number;
  nominal: Percentiles;
  real: Percentiles;
}

export interface ProjectionInput {
  weights: SleeveWeights;
  cma: Cma;
  startCents: number;
  monthlyCents: number;
  years: number;
  seed?: number;
  paths?: number;
}

const Z90 = 1.2815515655446004;
const DEFAULT_PATHS = 2000;
const DEFAULT_SEED = 20_261_129;

/** Expected arithmetic return and volatility of a sleeve mix. */
export function portfolioMoments(weights: SleeveWeights, cma: Cma): { mean: number; vol: number } {
  const total = SLEEVES.reduce((s, k) => s + weights[k], 0);
  if (total <= 0) return { mean: 0, vol: 0 };
  let mean = 0;
  let variance = 0;
  for (const a of SLEEVES) {
    const wa = weights[a] / total;
    if (wa === 0) continue;
    const sa = cma.sleeves[a];
    mean += wa * (sa.returnBps / BPS);
    for (const b of SLEEVES) {
      const wb = weights[b] / total;
      if (wb === 0) continue;
      const sb = cma.sleeves[b];
      variance += wa * wb * (sa.volBps / BPS) * (sb.volBps / BPS) * cma.correlation(a, b);
    }
  }
  return { mean, vol: Math.sqrt(Math.max(0, variance)) };
}

/** Lognormal parameters of one year's growth factor with the given moments. */
function logParams(mean: number, vol: number): { mu: number; sigma: number } {
  const g = 1 + mean;
  if (g <= 0) return { mu: Math.log(1e-6), sigma: 0 };
  const sigma2 = Math.log(1 + (vol * vol) / (g * g));
  return { mu: Math.log(g) - sigma2 / 2, sigma: Math.sqrt(sigma2) };
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf; error below 1.5e-7). */
export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** mulberry32: a small, fast, seedable PRNG with a 2^32 period. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Standard normal draws from a uniform source (Box–Muller, both halves used). */
function normalSource(uniform: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    while (u === 0) u = uniform();
    const v = uniform();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

/** Linear-interpolated quantile of sorted values. */
function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (pos - lo);
}

interface Simulation {
  finals: number[];
  /** Wealth of every path at the end of each year: `yearly[y][p]`, year 0 = the start. */
  yearly: number[][];
  drawdowns: number[];
  /** Contributions grown with inflation to the horizon, in cents. */
  inflatedContributions: number;
}

function simulate(
  input: ProjectionInput,
  mu: number,
  sigma: number,
  months: number,
  inflation: number,
): Simulation {
  const paths = input.paths ?? DEFAULT_PATHS;
  const normal = normalSource(seededRandom(input.seed ?? DEFAULT_SEED));
  const m = mu / 12;
  const s = sigma / Math.sqrt(12);
  const finals = new Array<number>(paths);
  const drawdowns = new Array<number>(paths);
  const years = months / 12;
  const yearly = Array.from({ length: years + 1 }, () => new Array<number>(paths));
  for (let p = 0; p < paths; p++) {
    let wealth = input.startCents;
    let index = 1;
    let peak = 1;
    let worst = 0;
    (yearly[0] as number[])[p] = wealth;
    for (let k = 0; k < months; k++) {
      wealth += input.monthlyCents;
      const growth = Math.exp(m + s * normal());
      wealth *= growth;
      index *= growth;
      if (index > peak) peak = index;
      const dd = 1 - index / peak;
      if (dd > worst) worst = dd;
      if ((k + 1) % 12 === 0) (yearly[(k + 1) / 12] as number[])[p] = wealth;
    }
    finals[p] = wealth;
    drawdowns[p] = worst;
  }
  // Each month's contribution keeps its purchasing power until the horizon.
  const monthlyInflation = (1 + inflation) ** (1 / 12);
  let inflated = input.startCents * monthlyInflation ** months;
  for (let k = 0; k < months; k++)
    inflated += input.monthlyCents * monthlyInflation ** (months - k);
  return { finals, drawdowns, yearly, inflatedContributions: inflated };
}

const round = (n: number) => Math.round(n);

function realOf(nominal: Percentiles, deflator: number): Percentiles {
  return {
    p10: round(nominal.p10 / deflator),
    p50: round(nominal.p50 / deflator),
    p90: round(nominal.p90 / deflator),
  };
}

export function project(input: ProjectionInput): Projection {
  const years = Math.max(1, Math.round(input.years));
  const months = years * 12;
  const { mean, vol } = portfolioMoments(input.weights, input.cma);
  const { mu, sigma } = logParams(mean, vol);
  const inflation = input.cma.inflationBps / BPS;
  const deflator = (1 + inflation) ** years;
  const contributedCents = input.startCents + input.monthlyCents * months;

  const sim = simulate(input, mu, sigma, months, inflation);
  const drawdowns = [...sim.drawdowns].sort((a, b) => a - b);
  const typicalWorstDrawdown = quantile(drawdowns, 0.5);

  if (input.monthlyCents === 0) {
    const spread = sigma * Math.sqrt(years);
    const center = mu * years;
    const at = (z: number) => input.startCents * Math.exp(center + z * spread);
    const nominal = { p10: round(at(-Z90)), p50: round(at(0)), p90: round(at(Z90)) };
    const path = Array.from({ length: years + 1 }, (_, y): ProjectionYear => {
      const c = mu * y;
      const sp = sigma * Math.sqrt(y);
      const v = (z: number) => round(input.startCents * Math.exp(c + z * sp));
      const n = y === years ? nominal : { p10: v(-Z90), p50: v(0), p90: v(Z90) };
      return {
        year: y,
        contributedCents: input.startCents,
        nominal: n,
        real: realOf(n, (1 + inflation) ** y),
      };
    });
    const probBelow = (threshold: number) =>
      spread === 0 ? (center < threshold ? 1 : 0) : normalCdf((threshold - center) / spread);
    return {
      years,
      method: "closed_form",
      expectedReturn: mean,
      volatility: vol,
      contributedCents,
      nominal,
      real: {
        p10: round(nominal.p10 / deflator),
        p50: round(nominal.p50 / deflator),
        p90: round(nominal.p90 / deflator),
      },
      lossProbability: input.startCents > 0 ? probBelow(0) : 0,
      realLossProbability: input.startCents > 0 ? probBelow(years * Math.log(1 + inflation)) : 0,
      typicalWorstDrawdown,
      path,
    };
  }

  const finals = [...sim.finals].sort((a, b) => a - b);
  const nominal = {
    p10: round(quantile(finals, 0.1)),
    p50: round(quantile(finals, 0.5)),
    p90: round(quantile(finals, 0.9)),
  };
  const share = (pred: (v: number) => boolean) => finals.filter(pred).length / finals.length;
  const path = sim.yearly.map((wealth, y): ProjectionYear => {
    let n = nominal;
    if (y < years) {
      const sorted = [...wealth].sort((a, b) => a - b);
      n = {
        p10: round(quantile(sorted, 0.1)),
        p50: round(quantile(sorted, 0.5)),
        p90: round(quantile(sorted, 0.9)),
      };
    }
    return {
      year: y,
      contributedCents: input.startCents + input.monthlyCents * 12 * y,
      nominal: n,
      real: realOf(n, (1 + inflation) ** y),
    };
  });
  return {
    years,
    method: "monte_carlo",
    expectedReturn: mean,
    volatility: vol,
    contributedCents,
    nominal,
    real: {
      p10: round(nominal.p10 / deflator),
      p50: round(nominal.p50 / deflator),
      p90: round(nominal.p90 / deflator),
    },
    lossProbability: share((v) => v < contributedCents),
    realLossProbability: share((v) => v < sim.inflatedContributions),
    typicalWorstDrawdown,
    path,
  };
}
